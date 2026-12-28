package api

import (
	"context"
	"crypto/rand"
	"encoding/json"
	"errors"
	"io"
	"log/slog"
	"net/http"
	"net/url"
	"regexp"
	"strings"
	"time"

	"github.com/alrayyes/forge-dashboard/internal/auth"
	"github.com/alrayyes/forge-dashboard/internal/oauth"
	"github.com/alrayyes/forge-dashboard/internal/settings"
)

// CreatedGitHubApp is the App GitHub made from a manifest. The client secret,
// private key and webhook secret are stored and never logged or returned.
type CreatedGitHubApp struct {
	ID       int64
	ClientID string
	Slug     string
	Name     string
	Owner    string

	ClientSecret  string
	PrivateKeyPEM string
	WebhookSecret string
}

// GitHubAppCreator finishes an App made from a manifest. Any error means
// GitHub did not do it; the cause is not passed on, since a request error can
// name the temporary code.
type GitHubAppCreator interface {
	// Convert exchanges the temporary code GitHub sent back for the App.
	Convert(ctx context.Context, code string) (CreatedGitHubApp, error)
	// SetHookConfig points the App's webhook at hookURL, signed with secret.
	SetHookConfig(ctx context.Context, appID int64, privateKeyPEM, hookURL, secret string) error
}

// GitHubAppManifestRequest matches components.schemas.GitHubAppManifestRequest.
type GitHubAppManifestRequest struct {
	Owner    string  `json:"owner"`
	Webhook  *bool   `json:"webhook"`
	ReturnTo *string `json:"returnTo"`
}

// GitHubAppManifestStart matches components.schemas.GitHubAppManifestStart.
type GitHubAppManifestStart struct {
	PostURL   string         `json:"postUrl"`
	Manifest  map[string]any `json:"manifest"`
	ExpiresAt time.Time      `json:"expiresAt"`
}

const (
	webhookNotSet          = "not_set"
	messageManifestStart   = "could not start creating the GitHub App; try again"
	githubWebhookPathStart = "/api/webhooks/github/"
	maxAppNameBytes        = 34
	manifestNamePrefix     = "Forge Board "
)

// githubOwnerPattern is what GitHub allows as an account or organization name.
var githubOwnerPattern = regexp.MustCompile(`^[A-Za-z0-9](?:[A-Za-z0-9-]{0,37}[A-Za-z0-9])?$`)

// manifestPermissions is what the board asks the new App for: reads for
// everything it shows, writes for what it does to a pull request or a waiting
// deployment, and the hooks it manages. "plan" is the one account permission:
// GitHub documents no manifest example of it, only the name GET /app reports.
func manifestPermissions() map[string]string {
	return map[string]string{
		"contents": "write", "issues": "write", "pull_requests": "write", "repository_hooks": "write",
		"actions": "write", "workflows": "write", "deployments": "write",
		"checks": "read", "statuses": "read", "administration": "read", "vulnerability_alerts": "read", "secret_scanning_alerts": "read", "repository_advisories": "read", "security_events": "read", "metadata": "read",
		"organization_self_hosted_runners": "read", "members": "read",
		"organization_administration": "read", "organization_plan": "read",
		"organization_personal_access_tokens": "read",
		accountPlanPermission:                 "read",
	}
}

// buildManifest is the manifest GitHub is sent. Every address comes from the
// configured origin, never from the request.
func buildManifest(origin, hookURL string, hookActive bool) map[string]any {
	name := manifestNamePrefix + strings.ToLower(rand.Text()[:6])
	if len(name) > maxAppNameBytes {
		name = name[:maxAppNameBytes]
	}

	return map[string]any{
		"name":                     name,
		"url":                      origin,
		"hook_attributes":          map[string]any{"url": hookURL, "active": hookActive},
		"redirect_url":             origin + "/api/v1/connections/github/app/created",
		"callback_urls":            []string{origin + "/api/v1/connections/github/callback"},
		"setup_url":                origin + "/api/v1/connections/github/installed",
		"setup_on_update":          true,
		"request_oauth_on_install": false,
		"public":                   false,
		"default_events":           []string{},
		"default_permissions":      manifestPermissions(),
	}
}

// manifestPostURL is where the browser posts the manifest: the account's page,
// or the organization's.
func manifestPostURL(owner, state string) string {
	query := "?" + url.Values{"state": {state}}.Encode()
	if owner == "" {
		return "https://github.com/settings/apps/new" + query
	}

	return "https://github.com/organizations/" + owner + "/settings/apps/new" + query
}

// readManifestRequest reads the start request and writes the 400 when it isn't usable.
func readManifestRequest(w http.ResponseWriter, r *http.Request) (GitHubAppManifestRequest, oauth.ReturnTo, bool) {
	var req GitHubAppManifestRequest

	dec := json.NewDecoder(http.MaxBytesReader(w, r.Body, maxRequestBodyBytes))
	dec.DisallowUnknownFields()

	if err := dec.Decode(&req); err != nil && !errors.Is(err, io.EOF) {
		writeJSON(w, http.StatusBadRequest, errorBody("the request is not JSON that says whether to set up the webhook"))

		return req, "", false
	}

	to, ok := returnTarget(req.ReturnTo)

	switch {
	case req.Webhook == nil:
		writeJSON(w, http.StatusBadRequest, fieldErrorBody("webhook", "webhook is required: say whether the App gets a webhook"))
	case req.Owner != "" && !githubOwnerPattern.MatchString(req.Owner):
		writeJSON(w, http.StatusBadRequest, fieldErrorBody("owner", "owner is not a GitHub account or organization name"))
	case !ok:
		writeJSON(w, http.StatusBadRequest, fieldErrorBody("returnTo", returnToProblem))
	default:
		return req, to, true
	}

	return req, "", false
}

// handleGitHubAppManifestStart answers POST /api/v1/connections/github/app/manifest.
func handleGitHubAppManifestStart(deps Deps) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		session, _ := auth.SessionToken(r)
		handleManifestStart(deps, func(to oauth.ReturnTo, webhook bool) manifestOwner {
			return manifestOwner{secret: session, to: to, webhook: webhook}
		}).ServeHTTP(w, r)
	}
}

// heldWebhookToken stands where the board's webhook token goes in the manifest
// of an App created during a setup hold. No delivery is accepted on it.
const heldWebhookToken = "pending"

// handleManifestStart builds the manifest and a state that belongs to whoever
// owner says.
func handleManifestStart(deps Deps, owner func(oauth.ReturnTo, bool) manifestOwner) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Cache-Control", "no-store")

		req, to, ok := readManifestRequest(w, r)
		if !ok {
			return
		}

		origin := strings.TrimSuffix(deps.PublicOrigin, "/")

		switch {
		case !deps.SettingsStore.CanSealSecrets():
			writeJSON(w, http.StatusConflict, errorBody(settings.ErrEncryptionKeyMissing.Error()))

			return
		case origin == "":
			writeJSON(w, http.StatusConflict, errorBody("this server doesn't know its own address (RP_ORIGIN), which the App needs"))

			return
		case deps.GitHubAppCreator == nil:
			serverError(w, r, errNoAppCreator, "this server can't create a GitHub App")

			return
		}

		hook := *req.Webhook && publicAddress(origin)
		mine := owner(to, hook)

		// A holder's App changes nothing until the claim, and its webhook gets
		// an address then.
		token := heldWebhookToken
		if !mine.held {
			// Better refused here than after the App exists on GitHub.
			if writeWayInRefusal(r.Context(), w, deps, githubForge, checkAppChange(r.Context(), deps, 0)) {
				return
			}

			var err error
			if token, _, err = deps.SettingsStore.EnsureWebhookCredentials(r.Context()); err != nil {
				slog.Error("github app: could not read the webhook address", "error", err)
				serverError(w, r, err, messageManifestStart)

				return
			}
		}

		state, expires := deps.manifests.begin(mine)

		writeJSON(w, http.StatusOK, GitHubAppManifestStart{
			PostURL:   manifestPostURL(req.Owner, state),
			Manifest:  buildManifest(origin, origin+githubWebhookPathStart+token, hook),
			ExpiresAt: expires,
		})
	}
}

// handleGitHubAppCreated answers GET /api/v1/connections/github/app/created,
// the address GitHub sends the browser to once the owner confirmed. Whatever
// goes wrong the answer is fixed text: the code, the App's secrets and GitHub's
// own errors are never echoed or logged.
func handleGitHubAppCreated(deps Deps) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		// The query holds a one-time code; no cache keeps it or the answer.
		w.Header().Set("Cache-Control", "no-store")

		q := r.URL.Query()
		session, _ := auth.SessionToken(r)

		attempt, ok := deps.manifests.take(session, q.Get("state"))
		if !ok {
			redirectSetupError(w, r, setupErrAppInvalidState)

			return
		}

		code := q.Get("code")
		if code == "" || deps.GitHubAppCreator == nil || !deps.SettingsStore.CanSealSecrets() {
			redirectSignInError(w, r, attempt.to, githubForge, setupErrAppCreationFailed)

			return
		}

		// The code works once and the App now exists on GitHub: the browser
		// leaving mustn't stop the save halfway.
		ctx := context.WithoutCancel(r.Context())

		created, err := deps.GitHubAppCreator.Convert(ctx, code)
		if err != nil {
			slog.Warn("github app: GitHub refused the manifest code")
			redirectSignInError(w, r, attempt.to, githubForge, setupErrAppCreationFailed)

			return
		}

		app := settings.GitHubApp{
			ID: created.ID, ClientID: created.ClientID, Slug: created.Slug, Name: created.Name, Owner: created.Owner,
			ClientSecret: created.ClientSecret, PrivateKeyPEM: created.PrivateKeyPEM,
			WebhookRequested: attempt.webhook,
		}

		if refused := appRefusalCode(ctx, deps, app.ID); refused != "" {
			redirectSignInError(w, r, attempt.to, githubForge, refused)

			return
		}

		saveCreatedApp(ctx, w, r, deps, attempt.to, attempt.webhook, app)
	}
}

// saveCreatedApp sets the webhook when one was asked for, stores and applies
// app, and sends the browser back to to.
func saveCreatedApp(ctx context.Context, w http.ResponseWriter, r *http.Request, deps Deps, to oauth.ReturnTo, webhook bool, app settings.GitHubApp) {
	hookSet := true
	if webhook {
		hookSet, _ = setAppWebhook(ctx, deps, &app)
	}

	if err := deps.SettingsStore.SaveGitHubApp(ctx, app); err != nil {
		slog.Error("github app: created on GitHub, but could not be saved", "error", err)
		redirectSignInError(w, r, to, githubForge, setupErrAppSaveFailed)

		return
	}

	applied, err := ApplyGitHubApp(ctx, deps)
	if err != nil {
		slog.Error("github app: saved, but applying it failed", "error", err)
		redirectAppNotApplied(w, r, to, applied)

		return
	}

	redirectAppCreated(w, r, to, hookSet, applied)
}

// redirectAppCreated sends the browser back once the App is saved. A webhook
// that could not be set is worth saying, as the App works without it. So is, on
// Settings, a grant of the replaced App that GitHub did not confirm revoking.
func redirectAppCreated(w http.ResponseWriter, r *http.Request, to oauth.ReturnTo, hookSet bool, applied GitHubAppApplied) {
	query := url.Values{}
	if !hookSet {
		query.Set("webhook", webhookNotSet)
	}

	if to != oauth.ReturnSetup {
		addRevokeWarning(query, applied)
		redirectSettings(w, r, query)

		return
	}

	if hookSet {
		redirectSignedIn(w, r, to)

		return
	}

	http.Redirect(w, r, setupPath+"?"+query.Encode(), http.StatusSeeOther)
}

// redirectAppNotApplied sends the browser back when the App is saved and
// applying it failed. The old sign-in may be gone already, so Settings is still
// told about its grant.
func redirectAppNotApplied(w http.ResponseWriter, r *http.Request, to oauth.ReturnTo, applied GitHubAppApplied) {
	if to == oauth.ReturnSetup {
		redirectSetupError(w, r, setupErrApplyFailed)

		return
	}

	setAuthOutcome(r.Context(), setupErrApplyFailed)

	query := url.Values{"error": {setupErrApplyFailed}, "forge": {githubForge}}
	addRevokeWarning(query, applied)
	redirectSettings(w, r, query)
}

// addRevokeWarning says why a removed sign-in's grant may still stand. It adds
// nothing when no sign-in was removed or GitHub confirmed the revocation.
func addRevokeWarning(query url.Values, applied GitHubAppApplied) {
	switch {
	case !applied.SignInRemoved:
	case applied.Revoked == nil:
		query.Set("revoke", "not_tried")
	case !*applied.Revoked:
		query.Set("revoke", "not_confirmed")
	}
}
