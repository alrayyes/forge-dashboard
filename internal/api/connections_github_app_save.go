package api

import (
	"context"
	"encoding/json"
	"errors"
	"log/slog"
	"net/http"
	"strings"

	"github.com/alrayyes/forge-dashboard/internal/settings"
)

// ErrGitHubAppKeyInvalid is what a GitHubAppVerifier answers for a private key
// that can't be read as a key.
var ErrGitHubAppKeyInvalid = errors.New("the private key could not be read")

// ErrGitHubAppKeyRejected is what a GitHubAppVerifier answers when GitHub
// refuses the key as the App ID's.
var ErrGitHubAppKeyRejected = errors.New("GitHub refused the private key for this App ID")

// ErrGitHubAppUnreachable is what a GitHubAppVerifier answers when GitHub
// could not be asked, or answered something unexpected.
var ErrGitHubAppUnreachable = errors.New("GitHub could not be reached")

// ErrGitHubAppUnknown is what a GitHubAppVerifier joins to
// ErrGitHubAppUnreachable when GitHub says it knows no such App.
var ErrGitHubAppUnknown = errors.New("GitHub knows no such App")

// GitHubAppIdentity is what GitHub says about an App, from `GET /app`.
type GitHubAppIdentity struct {
	ID       int64
	ClientID string
	Slug     string
	Name     string
	Owner    string
	// OwnerType is GitHub's "User" or "Organization"; empty when unsaid.
	OwnerType string
	// Permissions are the levels GitHub says the App has, by its own names.
	Permissions map[string]string
}

// GitHubAppVerifier asks GitHub who an App is, signing with the key as appID,
// or as the client ID when the App ID is not known.
type GitHubAppVerifier interface {
	Verify(ctx context.Context, appID int64, privateKeyPEM string) (GitHubAppIdentity, error)
	VerifyClientID(ctx context.Context, clientID, privateKeyPEM string) (GitHubAppIdentity, error)
}

// InstallationGrant is what GitHub says about one installation of the App.
type InstallationGrant struct {
	// Permissions are the levels the installation has accepted.
	Permissions map[string]string
	// SettingsURL is the installation's own settings page; empty when unsaid.
	SettingsURL string
	// AccountType is GitHub's "User" or "Organization"; empty when unsaid.
	AccountType string
}

// InstallationPermissionReader is what a GitHubAppVerifier may also do: read
// what one installation of the App has accepted, which can be less than the
// App was granted. A verifier without it leaves installations unchecked.
type InstallationPermissionReader interface {
	InstallationPermissions(ctx context.Context, appID int64, privateKeyPEM string, installationID int64) (InstallationGrant, error)
}

// AccountTypeReader is what a GitHubAppVerifier may also do: read GitHub's
// "User" or "Organization" for a login, without the App.
type AccountTypeReader interface {
	AccountType(ctx context.Context, login string) (string, error)
}

// GitHubAppInput matches components.schemas.GitHubAppInput.
type GitHubAppInput struct {
	// AppID is nil when GitHub is to be asked for it.
	AppID    *int64 `json:"appId"`
	ClientID string `json:"clientId"`
	// ClientSecret is nil when none was sent.
	ClientSecret *string `json:"clientSecret"`
	PrivateKey   string  `json:"privateKey"`
	// Webhook asks the board to point the App's webhook at itself.
	Webhook *bool `json:"webhook"`
}

// wantsWebhook defaults to true for a save without an App ID, where the client
// ID and key are all the person gives, and to false with one.
func (in GitHubAppInput) wantsWebhook() bool {
	if in.Webhook != nil {
		return *in.Webhook
	}

	return in.AppID == nil
}

const (
	maxAppFieldBytes = 16384
	messageSaveApp   = "could not save the GitHub App; try again"
	messageApplyApp  = "the GitHub App may already be saved and in effect; check it and send the request again"
)

// missingFields names the inputs that are empty or out of range, in the order
// the form shows them.
func (in GitHubAppInput) missingFields() []string {
	var fields []string

	if in.AppID != nil && *in.AppID < 1 {
		fields = append(fields, "appId")
	}

	if strings.TrimSpace(in.ClientID) == "" || len(in.ClientID) > 255 {
		fields = append(fields, "clientId")
	}

	if in.ClientSecret != nil && (strings.TrimSpace(*in.ClientSecret) == "" || len(*in.ClientSecret) > 1024) {
		fields = append(fields, "clientSecret")
	}

	if strings.TrimSpace(in.PrivateKey) == "" || len(in.PrivateKey) > maxAppFieldBytes {
		fields = append(fields, "privateKey")
	}

	return fields
}

// handleGitHubAppSave answers PUT /api/v1/connections/github/app.
func handleGitHubAppSave(deps Deps) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Cache-Control", "no-store")

		in, ok := readGitHubAppInput(w, r)
		if !ok {
			return
		}

		if !canSaveGitHubApp(w, r, deps) {
			return
		}

		ctx := context.WithoutCancel(r.Context())

		identity, ok := verifyGitHubApp(ctx, w, deps, in)
		if !ok {
			return
		}

		// Before the save: another App ends the GitHub sign-in.
		if writeWayInRefusal(ctx, w, deps, githubForge, checkAppChange(ctx, deps, identity.ID)) {
			return
		}

		hookFailure, err := storeGitHubApp(ctx, deps, in, identity)
		if err != nil {
			writeAppSaveFailure(w, r, err)

			return
		}

		applied, err := ApplyGitHubApp(ctx, deps)
		if err != nil {
			writeAppApplyFailure(ctx, w, r, deps, err)

			return
		}

		status, err := githubAppStatus(r, deps)
		if err != nil {
			slog.Error("github app: could not read the saved app", "error", errorChain(err))
			serverError(w, r, err, messageApplyApp)

			return
		}

		writeJSON(w, http.StatusOK, GitHubAppChange{
			Status: status, SignInRemoved: applied.SignInRemoved, Revoked: applied.Revoked, WebhookFailure: hookFailure,
		})
	}
}

func writeAppSaveFailure(w http.ResponseWriter, r *http.Request, err error) {
	if errors.Is(err, settings.ErrEncryptionKeyMissing) {
		writeJSON(w, http.StatusConflict, errorBody(err.Error()))

		return
	}

	slog.Error("github app: could not save the app", "error", err)
	serverError(w, r, err, messageSaveApp)
}

// writeAppApplyFailure answers for an App that was saved and not applied. The
// switch may have happened before the step that failed.
func writeAppApplyFailure(ctx context.Context, w http.ResponseWriter, r *http.Request, deps Deps, err error) {
	// The other way in went away between the check and here.
	if writeWayInRefusal(ctx, w, deps, githubForge, err) {
		return
	}

	slog.Error("github app: saved, but applying it failed", "error", err)
	serverError(w, r, err, messageApplyApp)
}

// checkAppChange refuses, before anything is stored, a change to another
// GitHub App while the sign-in it would end is the only way in. nextAppID is 0
// for an App that doesn't exist yet.
func checkAppChange(ctx context.Context, deps Deps, nextAppID int64) error {
	if deps.GitHubAppRuntime == nil {
		return nil
	}
	if cur := deps.GitHubAppRuntime.Current(); !cur.Configured || cur.ID == nextAppID {
		return nil
	}

	return deps.SettingsStore.CheckDisconnect(ctx, githubForge, false) //nolint:wrapcheck // matched by the caller
}

// appRefusalCode is checkAppChange for an App that now exists on GitHub: the
// code the browser is sent back with, "" to go on.
func appRefusalCode(ctx context.Context, deps Deps, appID int64) string {
	err := checkAppChange(ctx, deps, appID)
	if err == nil {
		return ""
	}

	slog.Warn("github app: created on GitHub, but not saved", "error", errorChain(err))
	if errors.Is(err, settings.ErrLastWayIn) {
		return setupErrLastWayIn
	}

	return setupErrAppSaveFailed
}

// verifyGitHubApp checks the input against GitHub and writes the refusal when
// it doesn't hold. It reports whether the caller may go on.
func verifyGitHubApp(ctx context.Context, w http.ResponseWriter, deps Deps, in GitHubAppInput) (GitHubAppIdentity, bool) {
	identity, err := askWhoTheAppIs(ctx, deps.GitHubAppVerifier, in)

	switch {
	case errors.Is(err, ErrGitHubAppKeyInvalid):
		writeJSON(w, http.StatusBadRequest, fieldErrorBody("privateKey", "privateKey is not a private key: paste the whole .pem file"))
	case errors.Is(err, ErrGitHubAppKeyRejected) && in.AppID == nil:
		writeJSON(w, http.StatusBadRequest, fieldErrorBody("privateKey", "GitHub did not accept privateKey for this clientId: check both belong to the same App"))
	case errors.Is(err, ErrGitHubAppKeyRejected):
		writeJSON(w, http.StatusBadRequest, fieldErrorBody("privateKey", "GitHub did not accept privateKey for this appId: check that the key belongs to this App"))
	case err != nil:
		slog.Warn("github app: could not check the app with GitHub", "error", err)
		writeJSON(w, http.StatusBadGateway, errorBody("GitHub could not be reached to check the app, so nothing was saved; try again"))
	case identity.ClientID != in.ClientID:
		writeJSON(w, http.StatusBadRequest, fieldErrorBody("clientId", "clientId is not this App's client ID: GitHub says another one"))
	default:
		return identity, true
	}

	return GitHubAppIdentity{}, false
}

// askWhoTheAppIs signs as the App ID when one was sent, else as the client ID.
// The identity it answers always carries the App ID.
func askWhoTheAppIs(ctx context.Context, verifier GitHubAppVerifier, in GitHubAppInput) (GitHubAppIdentity, error) {
	if in.AppID != nil {
		identity, err := verifier.Verify(ctx, *in.AppID, in.PrivateKey)
		identity.ID = *in.AppID

		return identity, err //nolint:wrapcheck // matched by the caller
	}

	identity, err := verifier.VerifyClientID(ctx, in.ClientID, in.PrivateKey)
	if err == nil && identity.ID < 1 {
		err = ErrGitHubAppUnreachable
	}

	return identity, err
}

// storeGitHubApp saves the checked app. The same app keeps the webhook secret
// it has, and the client secret when none was sent. It also says why GitHub did not take the webhook, when it did not.
func storeGitHubApp(ctx context.Context, deps Deps, in GitHubAppInput, identity GitHubAppIdentity) (WebhookFailure, error) {
	next := settings.GitHubApp{
		ID: identity.ID, ClientID: in.ClientID, Slug: identity.Slug, Name: identity.Name, Owner: identity.Owner,
		PrivateKeyPEM: in.PrivateKey,
	}

	if prev, found, err := deps.SettingsStore.GitHubApp(ctx); err == nil && found && prev.ID == identity.ID {
		next.ClientSecret = prev.ClientSecret
		next.WebhookSecret = prev.WebhookSecret
		next.WebhookRequested = prev.WebhookRequested
	}

	if in.ClientSecret != nil {
		next.ClientSecret = *in.ClientSecret
	}

	webhook := in.wantsWebhook()
	if webhook {
		next.WebhookRequested = true
		next.WebhookSecret = ""
	}

	// The app is stored before GitHub is asked, so a failed save never leaves
	// GitHub pointing at the board with nothing stored. If the second save fails
	// after GitHub took the hook, the status reads not_set and a repeat retries;
	// the board's webhook secret is its own and is kept either way.
	if err := deps.SettingsStore.SaveGitHubApp(ctx, next); err != nil || !webhook {
		return "", err //nolint:wrapcheck // the caller logs it
	}

	hookSet, failure := setAppWebhook(ctx, deps, &next)
	if !hookSet {
		return failure, nil
	}

	return "", deps.SettingsStore.SaveGitHubApp(ctx, next) //nolint:wrapcheck // the caller logs it
}

// setAppWebhook points the app's webhook at this board with the board's own
// secret, so deliveries verify like every other forge's. It reports whether
// GitHub took it, and only then keeps the secret on app. A board GitHub can't
// reach is not asked. When GitHub refuses, the second answer is the safe
// category of why.
func setAppWebhook(ctx context.Context, deps Deps, app *settings.GitHubApp) (bool, WebhookFailure) {
	origin := strings.TrimSuffix(deps.PublicOrigin, "/")
	if deps.GitHubAppCreator == nil || !publicAddress(origin) {
		return false, ""
	}

	token, secret, err := deps.SettingsStore.EnsureWebhookCredentials(ctx)
	if err != nil {
		slog.Error("github app: could not read the webhook credentials", "error", err)

		return false, ""
	}

	if err := deps.GitHubAppCreator.SetHookConfig(ctx, app.ID, app.PrivateKeyPEM, origin+githubWebhookPathStart+token, secret); err != nil {
		// No error attribute: the creator's error can echo the app's private key.
		// The category and status class are fixed words.
		reason, class := webhookFailureOf(err)
		slog.Warn("github app: could not set the webhook address on the app", "reason", string(reason), "status_class", class)

		return false, reason
	}

	app.WebhookSecret = secret

	return true, ""
}

// canSaveGitHubApp says whether this server can store secrets and check an
// app, and writes why not.
func canSaveGitHubApp(w http.ResponseWriter, r *http.Request, deps Deps) bool {
	switch {
	case !deps.SettingsStore.CanSealSecrets():
		writeJSON(w, http.StatusConflict, errorBody(settings.ErrEncryptionKeyMissing.Error()))
	case deps.GitHubAppVerifier == nil:
		serverError(w, r, errNoAppVerifier, "this server can't check a GitHub App")
	default:
		return true
	}

	return false
}

// readGitHubAppInput reads and checks the request body, and writes the 400
// when it is not usable.
func readGitHubAppInput(w http.ResponseWriter, r *http.Request) (GitHubAppInput, bool) {
	var in GitHubAppInput

	dec := json.NewDecoder(http.MaxBytesReader(w, r.Body, maxRequestBodyBytes))
	dec.DisallowUnknownFields()

	if err := dec.Decode(&in); err != nil {
		writeJSON(w, http.StatusBadRequest, errorBody("the request is not the GitHub App's details as JSON"))

		return GitHubAppInput{}, false
	}

	if fields := in.missingFields(); len(fields) > 0 {
		writeJSON(w, http.StatusBadRequest, fieldErrorBody(fields[0], "check "+strings.Join(fields, ", ")+": each is required"))

		return GitHubAppInput{}, false
	}

	return in, true
}
