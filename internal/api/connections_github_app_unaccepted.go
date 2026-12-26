package api

import (
	"context"
	"errors"
	"fmt"
	"log/slog"
	"net/http"
	"net/url"
	"strconv"
	"time"

	"github.com/alrayyes/forge-dashboard/internal/dashboard"
	"github.com/alrayyes/forge-dashboard/internal/settings"
)

// acceptanceWindow is how long a grant GitHub named is reused for the page's
// notice. It changes only when an owner acts on GitHub, which an installation
// delivery or a look at Settings forgets sooner.
const acceptanceWindow = time.Hour

// GitHubAppUnaccepted matches components.schemas.GitHubAppUnaccepted.
type GitHubAppUnaccepted struct {
	Accounts []GitHubAppUnacceptedAccount `json:"accounts"`
}

// GitHubAppUnacceptedAccount matches components.schemas.GitHubAppUnacceptedAccount.
type GitHubAppUnacceptedAccount struct {
	Forge   dashboard.Forge `json:"forge"`
	Account string          `json:"account"`
	// URL is where an owner of the account accepts them, "" when unknown.
	URL         string                          `json:"url"`
	Permissions []GitHubAppUnacceptedPermission `json:"permissions"`
}

// GitHubAppUnacceptedPermission matches components.schemas.GitHubAppUnacceptedPermission.
type GitHubAppUnacceptedPermission struct {
	Name     string `json:"name"`
	Required string `json:"required"`
}

// handleGitHubAppUnaccepted answers GET /api/v1/connections/github/app/unaccepted.
func handleGitHubAppUnaccepted(deps Deps) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Cache-Control", "no-store")

		accounts, err := unacceptedAccounts(r.Context(), deps)
		if err != nil {
			slog.Error("github app: could not read what installations accepted", "error", errorChain(err))
			serverError(w, r, err, "could not read the saved GitHub App")

			return
		}

		writeJSON(w, http.StatusOK, GitHubAppUnaccepted{Accounts: accounts})
	}
}

// unacceptedAccounts lists, for each installation on the board, what the App
// has and the installation has not accepted. What the App itself lacks is left
// out, since no installation can accept it, and so is whatever GitHub could not
// be asked about.
func unacceptedAccounts(ctx context.Context, deps Deps) ([]GitHubAppUnacceptedAccount, error) {
	out := []GitHubAppUnacceptedAccount{}

	saved, found, err := deps.SettingsStore.GitHubApp(ctx)
	if errors.Is(err, settings.ErrGitHubAppUnreadable) {
		return out, nil
	}
	if err != nil {
		return nil, fmt.Errorf("read the saved GitHub App: %w", err)
	}
	reader, canRead := deps.GitHubAppVerifier.(InstallationPermissionReader)
	if !found || !canRead || saved.ID != deps.githubAppInUse().ID {
		return out, nil
	}

	stored, err := deps.SettingsStore.Installations(ctx)
	if err != nil {
		return nil, fmt.Errorf("list installations: %w", err)
	}

	// Bounded on its own clock, as a client that leaves must not record a
	// failure the next reader is then told about.
	ctx, cancel := context.WithTimeout(context.WithoutCancel(ctx), permissionCheckBound(deps.PermissionCheckTimeout))
	defer cancel()

	grants := appGrants{deps: deps, reader: reader, app: saved}
	appLacks, known := grants.appLacks(ctx)
	if !known {
		return out, nil
	}

	link := ""
	if saved.Slug != "" {
		link = "https://github.com/apps/" + url.PathEscape(saved.Slug) + "/installations/new"
	}

	for _, in := range stored {
		if !in.Enabled || in.Hidden || in.Status != settings.InstallationConnected {
			continue
		}

		permissions := grants.unaccepted(ctx, in.ID, appLacks)
		if len(permissions) == 0 {
			continue
		}

		account := in.AccountLogin
		if account == "" {
			account = "Installation " + strconv.FormatInt(in.ID, 10)
		}
		out = append(out, GitHubAppUnacceptedAccount{Forge: dashboard.ForgeGitHub, Account: account, URL: link, Permissions: permissions})
	}

	return out, nil
}

// appGrants asks what the saved App and its installations were granted, through
// the hour-long cache.
type appGrants struct {
	deps   Deps
	reader InstallationPermissionReader
	app    settings.GitHubApp
}

// read is the grant of one installation, or of the App itself for 0.
func (g appGrants) read(installation int64, ask func() (map[string]string, error)) (map[string]string, bool) {
	return g.deps.acceptance.read(g.app.ID, installation, func() (map[string]string, bool) {
		granted, err := ask()
		if err != nil {
			if g.deps.appPermissionOutage.failed() {
				slog.Warn("github app: could not read permissions", "installation", installation, "error", err)
			}

			return nil, false
		}

		return granted, true
	})
}

// appLacks names what the App itself does not have.
func (g appGrants) appLacks(ctx context.Context) (map[string]bool, bool) {
	has, known := g.read(0, func() (map[string]string, error) {
		identity, err := g.deps.GitHubAppVerifier.Verify(ctx, g.app.ID, g.app.PrivateKeyPEM)

		return identity.Permissions, err //nolint:wrapcheck // only logged
	})

	lacks := map[string]bool{}
	for _, p := range missingAppPermissions(has) {
		lacks[p.Name+":"+p.Required] = true
	}

	return lacks, known
}

// levelToAccept is what accepting p grants: the higher level where the App has
// it, as GitHub offers an installation what the App holds.
func levelToAccept(p GitHubAppPermission, appLacks map[string]bool) string {
	for _, want := range requiredAppPermissions {
		if want.upgrade && want.name == p.Name && !appLacks[want.name+":"+want.level] {
			return want.level
		}
	}

	return p.Required
}

// unaccepted is what the App has and this installation has not accepted, none
// when GitHub could not be asked.
func (g appGrants) unaccepted(ctx context.Context, installation int64, appLacks map[string]bool) []GitHubAppUnacceptedPermission {
	granted, known := g.read(installation, func() (map[string]string, error) {
		grant, err := g.reader.InstallationPermissions(ctx, g.app.ID, g.app.PrivateKeyPEM, installation)

		return grant.Permissions, err //nolint:wrapcheck // only logged
	})
	if !known {
		return nil
	}

	var out []GitHubAppUnacceptedPermission
	for _, p := range missingAppPermissions(granted) {
		if !appLacks[p.Name+":"+p.Required] {
			out = append(out, GitHubAppUnacceptedPermission{Name: p.Name, Required: levelToAccept(p, appLacks)})
		}
	}

	return out
}
