package api

import (
	"context"
	"errors"
	"fmt"
	"log/slog"
	"net/http"
	"net/netip"
	"net/url"
	"strings"

	"github.com/alrayyes/forge-dashboard/internal/oauth"
	"github.com/alrayyes/forge-dashboard/internal/settings"
)

// GitHubAppStatus matches components.schemas.GitHubAppStatus.
type GitHubAppStatus struct {
	App           *GitHubApp    `json:"app"`
	CanSave       bool          `json:"canSave"`
	PublicAddress bool          `json:"publicAddress"`
	Urls          GitHubAppURLs `json:"urls"`
	// SavedUnreadable is true when an app is saved but can't be opened (no
	// ENCRYPTION_KEY, or not the key that sealed it). It is a fact: the app
	// shown is then the server's, if any, and removing the saved one recovers.
	SavedUnreadable bool `json:"savedUnreadable"`
}

// GitHubAppURLs are the addresses an app is registered under.
type GitHubAppURLs struct {
	Homepage string `json:"homepage"`
	Callback string `json:"callback"`
	Setup    string `json:"setup"`
}

// GitHubApp matches components.schemas.GitHubApp. It holds no secret: the
// client secret, private key and webhook secret have no field here.
type GitHubApp struct {
	Source string `json:"source"`
	// Active is whether the running board reads with this app. A saved app
	// applies at the next start, so it is false until then.
	Active      bool   `json:"active"`
	AppID       int64  `json:"appId"`
	ClientID    string `json:"clientId"`
	Slug        string `json:"slug"`
	Name        string `json:"name"`
	Owner       string `json:"owner"`
	SettingsURL string `json:"settingsUrl"`
	// Fallback is what removing a saved app leaves; nil for none.
	Fallback *GitHubAppFallback `json:"fallback"`
	// MissingPermissions is null until permissions are checked.
	MissingPermissions []GitHubAppPermission `json:"missingPermissions"`
	Webhook            string                `json:"webhook"`
}

// GitHubAppFallback matches components.schemas.GitHubAppFallback.
type GitHubAppFallback struct {
	Source string `json:"source"`
	AppID  int64  `json:"appId"`
	Name   string `json:"name"`
}

// GitHubAppPermission matches components.schemas.GitHubAppPermission.
type GitHubAppPermission struct {
	Name     string `json:"name"`
	Required string `json:"required"`
	Granted  string `json:"granted"`
	Optional bool   `json:"optional"`
}

// GitHubAppChange matches components.schemas.GitHubAppChange.
type GitHubAppChange struct {
	Status        GitHubAppStatus `json:"status"`
	SignInRemoved bool            `json:"signInRemoved"`
	Revoked       *bool           `json:"revoked"`
}

const (
	appSourceSaved      = "saved"
	appSourceServer     = "server"
	appWebhookUnmanaged = "unmanaged"
)

// githubAppStatus reads the app in effect: the saved one, else the server's
// variables, else none.
func githubAppStatus(r *http.Request, deps Deps) (GitHubAppStatus, error) {
	origin := strings.TrimSuffix(deps.PublicOrigin, "/")
	status := GitHubAppStatus{
		CanSave:       deps.SettingsStore.CanSealSecrets(),
		PublicAddress: publicAddress(origin),
		Urls: GitHubAppURLs{
			Homepage: origin,
			Callback: origin + "/api/v1/connections/github/callback",
			Setup:    origin + "/api/v1/connections/github/installed",
		},
	}

	saved, found, err := deps.SettingsStore.GitHubApp(r.Context())
	if errors.Is(err, settings.ErrGitHubAppUnreadable) {
		status.SavedUnreadable = true
		found, err = false, nil
	}

	if err != nil {
		return GitHubAppStatus{}, fmt.Errorf("read the saved GitHub App: %w", err)
	}

	var server *GitHubApp
	if s := deps.GitHubServerApp; s.ID != 0 {
		server = &GitHubApp{
			Source: appSourceServer, Active: deps.GitHubAppSource == appSourceServer,
			AppID: s.ID, ClientID: s.ClientID, Slug: s.Slug,
			SettingsURL: githubAppPage(s.Slug), Webhook: appWebhookUnmanaged,
		}
	}

	switch {
	case found:
		app := savedApp(saved)
		app.Active = deps.GitHubAppSource == appSourceSaved && deps.GitHubAppID == saved.ID
		if server != nil {
			app.Fallback = &GitHubAppFallback{Source: appSourceServer, AppID: server.AppID, Name: server.Name}
		}

		status.App = &app
	case server != nil:
		status.App = server
	}

	return status, nil
}

func savedApp(s settings.GitHubApp) GitHubApp {
	return GitHubApp{
		Source: appSourceSaved, AppID: s.ID, ClientID: s.ClientID, Slug: s.Slug, Name: s.Name, Owner: s.Owner,
		SettingsURL: githubAppPage(s.Slug), Webhook: appWebhookUnmanaged,
	}
}

// githubAppPage is the app's page on GitHub, where its owner reaches the
// settings. Empty when the slug is unknown.
func githubAppPage(slug string) string {
	if slug == "" {
		return ""
	}

	return "https://github.com/apps/" + slug
}

// publicAddress says whether GitHub can be expected to reach origin: not
// localhost, not a loopback, private or link-local address, and not a name with
// no dot (an internal host).
func publicAddress(origin string) bool {
	u, err := url.Parse(origin)
	if err != nil || u.Hostname() == "" {
		return false
	}

	host := strings.ToLower(u.Hostname())
	if ip, err := netip.ParseAddr(host); err == nil {
		return !ip.IsLoopback() && !ip.IsPrivate() && !ip.IsLinkLocalUnicast() && !ip.IsUnspecified()
	}

	return strings.Contains(host, ".") && host != "localhost" &&
		!strings.HasSuffix(host, ".localhost") && !strings.HasSuffix(host, ".local") && !strings.HasSuffix(host, ".internal")
}

// handleGitHubAppGet answers GET /api/v1/connections/github/app.
func handleGitHubAppGet(deps Deps) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Cache-Control", "no-store")

		status, err := githubAppStatus(r, deps)
		if err != nil {
			slog.Error("github app: could not read the saved app")
			writeJSON(w, http.StatusInternalServerError, errorBody("could not read the saved GitHub App"))

			return
		}

		writeJSON(w, http.StatusOK, status)
	}
}

// handleGitHubAppDelete answers DELETE /api/v1/connections/github/app.
func handleGitHubAppDelete(deps Deps) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Cache-Control", "no-store")

		change := GitHubAppChange{}

		forgets, err := removalChangesApp(r.Context(), deps)
		if err == nil {
			change.SignInRemoved = forgets
			err = removeSavedApp(r.Context(), deps, forgets, &change)
		}

		if err != nil {
			slog.Error("github app: could not remove the saved app")
			writeJSON(w, http.StatusInternalServerError, errorBody("could not remove the saved GitHub App"))

			return
		}

		change.Status, err = githubAppStatus(r, deps)
		if err != nil {
			slog.Error("github app: could not read the saved app")
			writeJSON(w, http.StatusInternalServerError, errorBody("could not read the saved GitHub App"))

			return
		}

		writeJSON(w, http.StatusOK, change)
	}
}

// removalChangesApp says whether removing the saved app changes which App ID the
// board runs as, so what belonged to the old one has to go. It does when the
// board runs as the saved app and the one that applies next, the server's or
// none, has another ID. With no saved app left there is nothing to change.
func removalChangesApp(ctx context.Context, deps Deps) (bool, error) {
	_, found, err := deps.SettingsStore.GitHubApp(ctx)
	if errors.Is(err, settings.ErrGitHubAppUnreadable) {
		found, err = true, nil
	}

	if err != nil {
		return false, fmt.Errorf("read the saved GitHub App: %w", err)
	}

	return found && deps.GitHubAppSource == appSourceSaved && deps.GitHubAppID != deps.GitHubServerApp.ID, nil
}

// removeSavedApp removes the saved app. With forget it first asks GitHub to
// revoke the linked grant, with the running app's own client secret since the
// secret goes with the app, then removes the sign-in, every installation and
// the app in one step and records on change whether the grant was revoked. A
// grant GitHub does not confirm is not an error: the change still happens.
func removeSavedApp(ctx context.Context, deps Deps, forget bool, change *GitHubAppChange) error {
	if !forget {
		if err := deps.SettingsStore.DeleteGitHubApp(ctx); err != nil {
			return fmt.Errorf("remove the saved GitHub App: %w", err)
		}

		return nil
	}

	linked, err := deps.SettingsStore.HasOAuthToken(ctx, githubForge)
	if err != nil {
		return fmt.Errorf("read the sign-in: %w", err)
	}

	end := endLink(removeOnly)
	if deps.GitHubOAuth != nil {
		end = deps.GitHubOAuth.DisconnectWith
	}

	err = unlink(ctx, deps, end, deps.SettingsStore.RemoveGitHubAppForgettingSignIn)

	switch {
	case errors.Is(err, oauth.ErrNotRevoked):
		change.Revoked = new(false)
	case err != nil:
		return err
	case linked && deps.GitHubOAuth != nil:
		change.Revoked = new(true)
	case linked:
		// No client to ask GitHub with, so the grant was not revoked.
		change.Revoked = new(false)
	}

	return nil
}
