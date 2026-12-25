package api

import (
	"context"
	"errors"
	"fmt"
	"log/slog"
	"slices"
	"strings"
	"sync"
	"time"

	"github.com/alrayyes/forge-dashboard/internal/dashboard"
)

// routedSource is a source that reads through installations of one forge, and
// says which one a repo goes to.
type routedSource interface {
	RouteOf(owner, name string) (id int64, account string, learned bool)
}

// readFailureAttrs are the log attributes that say which installation a failed
// read went through. With several installations "Not Found" can mean the repo
// was sent to one that cannot see it; routed=false means no fetch had reported
// the repo yet, so the first installation was tried by default.
func readFailureAttrs(src dashboard.Source, owner, name string) []any {
	r, ok := src.(routedSource)
	if !ok {
		return nil
	}
	id, account, learned := r.RouteOf(owner, name)
	if id == 0 {
		return nil
	}

	return []any{"installation", id, "account", account, "routed", learned}
}

// warnReadFailed logs a failed on-demand read with the installation it used.
func warnReadFailed(msg string, src dashboard.Source, owner, name string, attrs ...any) {
	slog.Warn(msg, append(attrs, readFailureAttrs(src, owner, name)...)...)
}

// installationPermissionCode is the error code of a read an installation may
// have been refused for lacking a permission. components.schemas.Error.
const installationPermissionCode = "installation_permission"

// explainReadFailure is what a failed on-demand read tells the person, with its
// error code. GitHub answers Not Found, not Forbidden, when an installation's
// token lacks a permission for a private repo, so a Not Found from the
// installation that lists the repo says which permissions it has not accepted.
// Where all of them are there, the message is left as the forge gave it.
func explainReadFailure(ctx context.Context, deps Deps, src dashboard.Source, owner, name string, err error) (string, string) {
	var clientErr *dashboard.ClientError
	if !errors.As(err, &clientErr) || clientErr.Kind != dashboard.ForgeErrorNotFound {
		return err.Error(), ""
	}

	r, ok := src.(routedSource)
	if !ok {
		return err.Error(), ""
	}

	id, account, learned := r.RouteOf(owner, name)
	if !learned || id == 0 {
		return err.Error(), ""
	}

	who := "the GitHub App installation that reads it"
	if login := installationAccount(ctx, deps, id, account); login != "" {
		who = "the " + login + " installation"
	}

	granted, known := grantedToInstallation(ctx, deps, id)
	if !known {
		return fmt.Sprintf("%s (%s may be missing a permission)", err, who), installationPermissionCode
	}

	var missing []string
	for _, p := range missingAppPermissions(granted) {
		if !p.Optional {
			missing = append(missing, permissionSentence(p))
		}
	}
	if len(missing) == 0 {
		return err.Error(), ""
	}
	slices.Sort(missing)

	return fmt.Sprintf("%s (%s is missing %s. Accept the permissions on GitHub)", err, who, strings.Join(missing, "; ")), installationPermissionCode
}

// permissionSentence words one missing permission as Settings does.
func permissionSentence(p GitHubAppPermission) string {
	name := strings.ReplaceAll(p.Name, "_", " ")
	name = strings.ToUpper(name[:1]) + name[1:]
	has := p.Granted + " access"
	if p.Granted == "none" {
		has = "no access"
	}

	return fmt.Sprintf("%s: needs %s access, has %s", name, p.Required, has)
}

// installationAccount is the login an installation belongs to, or fallback when
// the store does not know it.
func installationAccount(ctx context.Context, deps Deps, id int64, fallback string) string {
	stored, err := deps.SettingsStore.Installations(ctx)
	if err != nil {
		slog.Warn("github app: could not read the saved installations", "error", err)

		return fallback
	}

	for _, in := range stored {
		if in.ID == id && in.AccountLogin != "" {
			return in.AccountLogin
		}
	}

	return fallback
}

// grantedToInstallation is what the installation has accepted, and false when
// GitHub could not be asked.
func grantedToInstallation(ctx context.Context, deps Deps, id int64) (map[string]string, bool) {
	reader, ok := deps.GitHubAppVerifier.(InstallationPermissionReader)
	if !ok {
		return nil, false
	}

	appID, key, ok := appKeyInUse(ctx, deps)
	if !ok {
		return nil, false
	}

	return deps.installationGrants.read(appID, id, func() (map[string]string, bool) {
		// Bounded on its own clock: a client that disconnects must not record
		// a failure the next reader is then told about.
		ctx, cancel := context.WithTimeout(context.WithoutCancel(ctx), permissionCheckBound(deps.PermissionCheckTimeout))
		defer cancel()

		grant, err := reader.InstallationPermissions(ctx, appID, key, id)
		if err != nil {
			if deps.appPermissionOutage.failed() {
				slog.Warn("github app: could not read an installation's permissions", "installation", id, "error", err)
			}

			return nil, false
		}

		return grant.Permissions, true
	})
}

// appKeyInUse is the ID and private key of the App the board reads with.
func appKeyInUse(ctx context.Context, deps Deps) (int64, string, bool) {
	inUse := deps.githubAppInUse()

	saved, found, err := deps.SettingsStore.GitHubApp(ctx)
	if err != nil || !found || saved.ID != inUse.ID {
		return 0, "", false
	}

	return saved.ID, saved.PrivateKeyPEM, true
}

// installationGrantWindow is how long what GitHub answered about an
// installation, a failure included, is reused, so a row that keeps failing does
// not ask each time.
const installationGrantWindow = time.Minute

// installationGrants keeps what installations accepted. A nil one, as in Deps
// built without NewMux, keeps nothing.
type installationGrants struct {
	now func() time.Time
	// keep is how long an answer GitHub gave is reused; zero means
	// installationGrantWindow, which a failure always gets.
	keep    time.Duration
	mu      sync.Mutex
	entries map[installationGrantKey]*installationGrant
}

type installationGrantKey struct{ app, installation int64 }

// installationGrant is one installation's answer. Its mutex is held while
// GitHub is asked, so concurrent reads of a cold or expired entry share a call.
type installationGrant struct {
	mu      sync.Mutex
	granted map[string]string
	known   bool
	until   time.Time
}

func newInstallationGrants(now func() time.Time) *installationGrants {
	if now == nil {
		now = time.Now
	}

	return &installationGrants{now: now, entries: map[installationGrantKey]*installationGrant{}}
}

func (g *installationGrants) entry(key installationGrantKey) *installationGrant {
	g.mu.Lock()
	defer g.mu.Unlock()

	e, ok := g.entries[key]
	if !ok {
		e = &installationGrant{}
		g.entries[key] = e
	}

	return e
}

// forget drops every kept answer, so the next read asks again.
func (g *installationGrants) forget() {
	if g == nil {
		return
	}

	g.mu.Lock()
	defer g.mu.Unlock()

	clear(g.entries)
}

// read is the kept answer, or else what ask says.
func (g *installationGrants) read(app, installation int64, ask func() (map[string]string, bool)) (map[string]string, bool) {
	if g == nil {
		return ask()
	}

	e := g.entry(installationGrantKey{app, installation})

	e.mu.Lock()
	defer e.mu.Unlock()

	if !g.now().Before(e.until) {
		e.granted, e.known = ask()
		window := installationGrantWindow
		if e.known && g.keep > 0 {
			window = g.keep
		}
		e.until = g.now().Add(window)
	}

	return e.granted, e.known
}
