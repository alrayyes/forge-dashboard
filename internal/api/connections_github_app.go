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
	// Active is whether the running board reads with this app.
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
	// Installations is each saved installation with what it has not accepted.
	// It is empty for a server app without its key.
	Installations []GitHubAppInstallation `json:"installations"`
	Webhook       string                  `json:"webhook"`
}

// GitHubAppInstallation matches components.schemas.GitHubAppInstallation.
type GitHubAppInstallation struct {
	ID           int64  `json:"id"`
	AccountLogin string `json:"accountLogin"`
	// MissingPermissions is null until the installation's permissions are read.
	MissingPermissions []GitHubAppPermission `json:"missingPermissions"`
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
	// WebhookFailure is why GitHub did not take the webhook just asked for.
	WebhookFailure WebhookFailure `json:"webhookFailure,omitempty"`
}

const (
	appSourceSaved      = "saved"
	appSourceServer     = "server"
	appWebhookUnmanaged = "unmanaged"
	appWebhookSet       = "set"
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

	inUse := deps.githubAppInUse()

	var server *GitHubApp
	if s := inUse.Server; s.ID != 0 {
		server = &GitHubApp{
			Source: appSourceServer, Active: inUse.Source == appSourceServer,
			AppID: s.ID, ClientID: s.ClientID, Slug: s.Slug,
			SettingsURL: githubAppPage(s.Slug), Webhook: appWebhookUnmanaged, Installations: []GitHubAppInstallation{},
			Name: deps.appNames.nameOf(r.Context(), deps, s.ID, s.PrivateKeyPEM),
		}
	}

	switch {
	case found:
		app := savedApp(saved)
		app.Active = inUse.Source == appSourceSaved && inUse.ID == saved.ID
		app.MissingPermissions = checkSavedAppPermissions(r.Context(), deps, saved.ID, saved.PrivateKeyPEM)

		app.Installations = checkInstallationPermissions(r.Context(), deps, saved.ID, saved.PrivateKeyPEM)

		if server != nil {
			app.Fallback = &GitHubAppFallback{Source: appSourceServer, AppID: server.AppID, Name: server.Name}
		}

		status.App = &app
	case server != nil:
		// The server's App is checked like a saved one. Without its key, or
		// with nothing to ask GitHub with, there is nothing to check it by.
		if key := inUse.Server.PrivateKeyPEM; key != "" {
			// The App-wide permissions come with the name's read, so they cost
			// GitHub no call of their own.
			if _, granted, ok := deps.appNames.identityOf(r.Context(), deps, server.AppID, key); ok {
				server.MissingPermissions = missingAppPermissions(granted)
			}
			server.Installations = checkInstallationPermissions(r.Context(), deps, server.AppID, key)
		}
		status.App = server
	}

	return status, nil
}

func savedApp(s settings.GitHubApp) GitHubApp {
	return GitHubApp{
		Source: appSourceSaved, AppID: s.ID, ClientID: s.ClientID, Slug: s.Slug, Name: s.Name, Owner: s.Owner,
		SettingsURL: githubAppPage(s.Slug), Webhook: savedWebhook(s), Installations: []GitHubAppInstallation{},
	}
}

// savedWebhook says where a saved app's webhook stands: never asked for, set,
// or asked for and not (yet) set.
func savedWebhook(s settings.GitHubApp) string {
	switch {
	case !s.WebhookRequested:
		return appWebhookUnmanaged
	case s.WebhookSecret != "":
		return appWebhookSet
	default:
		return webhookNotSet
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
			slog.Error("github app: could not read the saved app", "error", errorChain(err))
			serverError(w, r, err, "could not read the saved GitHub App")

			return
		}

		writeJSON(w, http.StatusOK, status)
	}
}

// handleGitHubAppDelete answers DELETE /api/v1/connections/github/app.
func handleGitHubAppDelete(deps Deps) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Cache-Control", "no-store")

		applied, err := RemoveGitHubApp(context.WithoutCancel(r.Context()), deps)
		if err != nil {
			slog.Error("github app: could not remove the saved app", "error", err)
			serverError(w, r, err, "could not remove the saved GitHub App; try again")

			return
		}

		status, err := githubAppStatus(r, deps)
		if err != nil {
			slog.Error("github app: could not read the saved app", "error", errorChain(err))
			serverError(w, r, err, "could not read the saved GitHub App")

			return
		}

		writeJSON(w, http.StatusOK, GitHubAppChange{Status: status, SignInRemoved: applied.SignInRemoved, Revoked: applied.Revoked})
	}
}
