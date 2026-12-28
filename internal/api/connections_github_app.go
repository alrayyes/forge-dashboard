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
	// ENCRYPTION_KEY, or not the key that sealed it). It is a fact: no app is
	// shown then, and removing the saved one recovers.
	SavedUnreadable bool `json:"savedUnreadable"`
	// Replacement is the unfinished replacement of the saved App, or null.
	Replacement *GitHubAppReplacement `json:"replacement"`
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
	// Active is whether the running board reads with this app.
	Active      bool   `json:"active"`
	AppID       int64  `json:"appId"`
	ClientID    string `json:"clientId"`
	Slug        string `json:"slug"`
	Name        string `json:"name"`
	Owner       string `json:"owner"`
	SettingsURL string `json:"settingsUrl"`
	// PermissionsURL is where the App's owner changes its permissions; empty
	// when the slug or the kind of owner is unknown.
	PermissionsURL string `json:"permissionsUrl"`
	// MissingPermissions is null until permissions are checked.
	MissingPermissions []GitHubAppPermission `json:"missingPermissions"`
	// Installations is each saved installation with what it has not accepted.
	Installations []GitHubAppInstallation `json:"installations"`
	Webhook       string                  `json:"webhook"`
}

// GitHubAppInstallation matches components.schemas.GitHubAppInstallation.
type GitHubAppInstallation struct {
	ID           int64  `json:"id"`
	AccountLogin string `json:"accountLogin"`
	// SettingsURL is empty when the installation could not be read.
	SettingsURL string `json:"settingsUrl"`
	// MissingPermissions is null until the installation's permissions are read.
	MissingPermissions []GitHubAppPermission `json:"missingPermissions"`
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

// GitHub's two kinds of App owner.
const (
	ownerUser         = "User"
	ownerOrganization = "Organization"
)

const (
	appWebhookUnmanaged = "unmanaged"
	appWebhookSet       = "set"
)

// githubAppStatus reads the saved app, if there is one.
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

	// Someone is looking at the App, so the page's notice reads GitHub afresh.
	deps.acceptance.forget()

	saved, found, err := deps.SettingsStore.GitHubApp(r.Context())
	if errors.Is(err, settings.ErrGitHubAppUnreadable) {
		status.SavedUnreadable = true
		found, err = false, nil
	}

	if err != nil {
		return GitHubAppStatus{}, fmt.Errorf("read the saved GitHub App: %w", err)
	}

	if found {
		app := savedApp(saved)
		app.Active = deps.githubAppInUse().ID == saved.ID
		// GitHub has nothing to say about an App it no longer knows.
		var missing bool
		if saved.Replacing != settings.ReplacingOldAppGone {
			identity, err := askSavedApp(r.Context(), deps, saved.ID, saved.PrivateKeyPEM)
			missing = saysGone(err)
			if err == nil {
				app.MissingPermissions = missingAppPermissions(identity.Permissions)
				app.PermissionsURL = githubPermissionsPage(saved.Slug, identity)
				saved.OwnerType = keepOwnerType(r.Context(), deps, saved, identity)
			}

			app.Installations = checkInstallationPermissions(r.Context(), deps, saved.ID, saved.PrivateKeyPEM)
		}

		status.App = &app
		status.Replacement = githubAppReplacement(saved)
		if status.Replacement != nil {
			status.Replacement.OldAppMissing = missing
		}
	}

	return status, nil
}

func savedApp(s settings.GitHubApp) GitHubApp {
	return GitHubApp{
		AppID: s.ID, ClientID: s.ClientID, Slug: s.Slug, Name: s.Name, Owner: s.Owner,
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

// githubOwnSettings is a page of the App's own settings, which for an
// organization's App sits under the organization.
func githubOwnSettings(ownerType, owner string) string {
	if ownerType == ownerOrganization && owner != "" {
		return "https://github.com/organizations/" + url.PathEscape(owner) + "/settings/apps"
	}

	return "https://github.com/settings/apps"
}

// githubPermissionsPage is where the App's permissions are changed, which
// for an organization's App sits under the organization. Empty when unknown.
func githubPermissionsPage(slug string, identity GitHubAppIdentity) string {
	if slug == "" {
		return ""
	}

	known := identity.OwnerType == ownerUser || (identity.OwnerType == ownerOrganization && identity.Owner != "")
	if !known {
		return ""
	}

	return githubOwnSettings(identity.OwnerType, identity.Owner) + "/" + url.PathEscape(slug) + "/permissions"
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
		if writeWayInRefusal(r.Context(), w, deps, githubForge, err) {
			return
		}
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
