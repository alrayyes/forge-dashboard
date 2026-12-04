package api

import (
	"fmt"
	"log/slog"
	"net/http"
	"net/netip"
	"net/url"
	"strings"

	"github.com/alrayyes/forge-dashboard/internal/settings"
)

// GitHubAppStatus matches components.schemas.GitHubAppStatus.
type GitHubAppStatus struct {
	App           *GitHubApp    `json:"app"`
	CanSave       bool          `json:"canSave"`
	PublicAddress bool          `json:"publicAddress"`
	Urls          GitHubAppURLs `json:"urls"`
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
	Source      string `json:"source"`
	AppID       *int64 `json:"appId"`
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
	AppID  *int64 `json:"appId"`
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
	if err != nil {
		return GitHubAppStatus{}, fmt.Errorf("read the saved GitHub App: %w", err)
	}

	var server *GitHubApp
	if deps.GitHubAppConfigured {
		id := deps.GitHubAppID
		server = &GitHubApp{
			Source: appSourceServer, AppID: &id, ClientID: deps.GitHubAppClientID, Slug: deps.GitHubAppSlug,
			SettingsURL: githubAppPage(deps.GitHubAppSlug), Webhook: appWebhookUnmanaged,
		}
	}

	switch {
	case found:
		app := savedApp(saved)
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
	id := s.ID

	return GitHubApp{
		Source: appSourceSaved, AppID: &id, ClientID: s.ClientID, Slug: s.Slug, Name: s.Name, Owner: s.Owner,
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

		if err := deps.SettingsStore.DeleteGitHubApp(r.Context()); err != nil {
			slog.Error("github app: could not remove the saved app")
			writeJSON(w, http.StatusInternalServerError, errorBody("could not remove the saved GitHub App"))

			return
		}

		status, err := githubAppStatus(r, deps)
		if err != nil {
			slog.Error("github app: could not read the saved app")
			writeJSON(w, http.StatusInternalServerError, errorBody("could not read the saved GitHub App"))

			return
		}

		writeJSON(w, http.StatusOK, GitHubAppChange{Status: status})
	}
}
