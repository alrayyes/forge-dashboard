package api

import (
	"context"
	"errors"
	"fmt"
	"log/slog"
	"net/http"
	"strings"
	"time"

	"github.com/alrayyes/forge-dashboard/internal/auth"
	"github.com/alrayyes/forge-dashboard/internal/oauth"
	"github.com/alrayyes/forge-dashboard/internal/settings"
)

// The GitHub side of a setup hold. The App the holder enters or creates is kept
// aside (heldAppStore), so nothing of it is the board's until the sign-in with
// it has made the holder the owner.

const messageAppAlready = "this board already has a GitHub App; it can be changed in Settings once the board has an owner"

// orHeldForGitHub is orHeld for a browser whose hold is for GitHub.
func orHeldForGitHub(deps Deps, held heldHandler, otherwise http.Handler) http.Handler {
	return orHeld(deps, func(w http.ResponseWriter, r *http.Request, secret string, hold auth.SetupHold) {
		if hold.Forge != githubForge {
			otherwise.ServeHTTP(w, r)

			return
		}
		held(w, r, secret, hold)
	}, otherwise)
}

// boardHasApp says whether the board has an App it can use. A hold neither
// replaces nor removes one. A saved App that can't be read signs nobody in, so
// the holder may give another.
func boardHasApp(ctx context.Context, deps Deps) (bool, error) {
	if deps.githubAppInUse().Configured {
		return true, nil
	}

	_, found, err := deps.SettingsStore.GitHubApp(ctx)
	switch {
	case errors.Is(err, settings.ErrGitHubAppUnreadable):
		return false, nil
	case err != nil:
		return false, fmt.Errorf("api: read the saved GitHub App: %w", err)
	default:
		return found, nil
	}
}

// refuseSecondApp answers for a holder that already has an App to use, and
// reports whether it did.
func refuseSecondApp(w http.ResponseWriter, r *http.Request, deps Deps, secret string) bool {
	has, err := boardHasApp(r.Context(), deps)
	if err != nil {
		serverError(w, r, err, "could not read the saved GitHub App")

		return true
	}
	if _, entered := deps.heldApp.get(secret); has || entered {
		writeJSON(w, http.StatusConflict, errorBody(messageAppAlready))

		return true
	}

	return false
}

// heldAppStatus is the App the holder signs in with, from what is stored: GitHub
// is not asked, and nothing of an earlier owner's installations is listed.
func heldAppStatus(ctx context.Context, deps Deps, secret string) (GitHubAppStatus, error) {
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

	app, found := deps.heldApp.get(secret)
	if !found {
		saved, ok, err := deps.SettingsStore.GitHubApp(ctx)
		switch {
		case errors.Is(err, settings.ErrGitHubAppUnreadable):
			status.SavedUnreadable = true
		case err != nil:
			return GitHubAppStatus{}, fmt.Errorf("api: read the saved GitHub App: %w", err)
		default:
			app, found = saved, ok
		}
	}
	if found {
		shown := savedApp(app)
		shown.Active = deps.githubAppInUse().ID == app.ID
		status.App = &shown
	}

	return status, nil
}

// heldAppGet is GET /api/v1/connections/github/app for the holder.
func heldAppGet(deps Deps) heldHandler {
	return func(w http.ResponseWriter, r *http.Request, secret string, _ auth.SetupHold) {
		w.Header().Set("Cache-Control", "no-store")

		status, err := heldAppStatus(r.Context(), deps, secret)
		if err != nil {
			serverError(w, r, err, "could not read the saved GitHub App")

			return
		}

		writeJSON(w, http.StatusOK, status)
	}
}

// heldAppSave is PUT /api/v1/connections/github/app for the holder.
func heldAppSave(deps Deps) heldHandler {
	return func(w http.ResponseWriter, r *http.Request, secret string, hold auth.SetupHold) {
		limitAuthAttempts(deps, deps.authStep(stepAppSave, fixedProvider(githubForge), recordSuccess,
			handleHeldAppSave(deps, secret, hold.ExpiresAt))).ServeHTTP(w, r)
	}
}

func handleHeldAppSave(deps Deps, secret string, until time.Time) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Cache-Control", "no-store")

		in, ok := readGitHubAppInput(w, r)
		if !ok || !canSaveGitHubApp(w, r, deps) || refuseSecondApp(w, r, deps, secret) {
			return
		}
		if in.ClientSecret == nil {
			writeJSON(w, http.StatusBadRequest, fieldErrorBody("clientSecret", "clientSecret is needed to sign in with the app"))

			return
		}

		ctx := context.WithoutCancel(r.Context())

		identity, ok := verifyGitHubApp(ctx, w, deps, in)
		if !ok {
			return
		}

		app := settings.GitHubApp{
			ID: identity.ID, ClientID: in.ClientID, Slug: identity.Slug, Name: identity.Name, Owner: identity.Owner,
			ClientSecret: *in.ClientSecret, PrivateKeyPEM: in.PrivateKey, WebhookRequested: in.wantsWebhook(),
		}
		if !deps.heldApp.add(secret, app, until) {
			writeJSON(w, http.StatusConflict, errorBody(messageAppAlready))

			return
		}

		status, err := heldAppStatus(ctx, deps, secret)
		if err != nil {
			serverError(w, r, err, messageSaveApp)

			return
		}

		writeJSON(w, http.StatusOK, GitHubAppChange{Status: status})
	}
}

// heldManifestStart is POST /api/v1/connections/github/app/manifest for the
// holder. Its state belongs to the hold, as there is no session to tie it to.
func heldManifestStart(deps Deps) heldHandler {
	return func(w http.ResponseWriter, r *http.Request, secret string, _ auth.SetupHold) {
		if refuseSecondApp(w, r, deps, secret) {
			return
		}
		handleManifestStart(deps, func(_ oauth.ReturnTo, webhook bool) manifestOwner {
			return manifestOwner{secret: secret, held: true, to: oauth.ReturnSetup, webhook: webhook}
		}).ServeHTTP(w, r)
	}
}

// heldAppCreated is GET /api/v1/connections/github/app/created for the holder.
func heldAppCreated(deps Deps) heldHandler {
	return func(w http.ResponseWriter, r *http.Request, secret string, hold auth.SetupHold) {
		deps.authStep(stepAppManifest, fixedProvider(githubForge), recordSuccess,
			handleHeldAppCreated(deps, secret, hold.ExpiresAt)).ServeHTTP(w, r)
	}
}

func handleHeldAppCreated(deps Deps, secret string, until time.Time) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Cache-Control", "no-store")

		q := r.URL.Query()
		attempt, ok := deps.manifests.takeHeld(secret, q.Get("state"))
		if !ok {
			redirectSetupError(w, r, setupErrAppInvalidState)

			return
		}

		code := q.Get("code")
		if code == "" || deps.GitHubAppCreator == nil || !deps.SettingsStore.CanSealSecrets() {
			redirectSetupError(w, r, setupErrAppCreationFailed)

			return
		}

		ctx := context.WithoutCancel(r.Context())

		created, err := deps.GitHubAppCreator.Convert(ctx, code)
		if err != nil {
			slog.Warn("github app: GitHub refused the manifest code")
			redirectSetupError(w, r, setupErrAppCreationFailed)

			return
		}

		app := settings.GitHubApp{
			ID: created.ID, ClientID: created.ClientID, Slug: created.Slug, Name: created.Name, Owner: created.Owner,
			ClientSecret: created.ClientSecret, PrivateKeyPEM: created.PrivateKeyPEM,
			WebhookRequested: attempt.webhook,
		}
		if has, err := boardHasApp(ctx, deps); err != nil || has || !deps.heldApp.add(secret, app, until) {
			slog.Warn("github app: created on GitHub, but not kept")
			redirectSetupError(w, r, setupErrAppSaveFailed)

			return
		}

		redirectAppCreated(w, r, oauth.ReturnSetup, true, GitHubAppApplied{})
	}
}

// heldGitHubStart is POST /api/v1/connections/github for the holder.
func heldGitHubStart(deps Deps) heldHandler {
	return func(w http.ResponseWriter, r *http.Request, secret string, _ auth.SetupHold) {
		limitAuthAttempts(deps, http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			w.Header().Set("Cache-Control", "no-store")

			app, entered := deps.heldApp.get(secret)
			if !entered && !deps.GitHubOAuth.Configured() {
				writeJSON(w, http.StatusBadRequest, errorBody("set up the GitHub App first"))

				return
			}

			authorizeURL, state := deps.GitHubOAuth.BeginHeld(app.ClientID, app.ClientSecret, oauth.ReturnSetup)
			err := deps.AuthStore.RememberSetupAttempt(r.Context(), secret, state, "", "")
			if errors.Is(err, auth.ErrSetupNotHeld) {
				writeJSON(w, http.StatusUnauthorized, errorBody("not authenticated"))

				return
			}
			if err != nil {
				serverError(w, r, err, "could not start the sign-in")

				return
			}

			writeJSON(w, http.StatusOK, connectionAuthorizeResponse{AuthorizeURL: authorizeURL})
		})).ServeHTTP(w, r)
	}
}

// heldGitHubCallback finishes the holder's sign-in, which makes that account
// the board's owner. A callback for anything else is next's.
func heldGitHubCallback(deps Deps, next http.Handler) http.Handler {
	return orHeldForGitHub(deps, func(w http.ResponseWriter, r *http.Request, secret string, hold auth.SetupHold) {
		if !hold.IsAttempt(r.URL.Query().Get("state")) {
			next.ServeHTTP(w, r)

			return
		}

		deps.authStep(stepConnect, fixedProvider(githubForge), recordSuccess,
			handleHeldGitHubCallback(deps, secret)).ServeHTTP(w, r)
	}, next)
}

func handleHeldGitHubCallback(deps Deps, secret string) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		loginCallbackHeaders(w)

		q := r.URL.Query()
		state, code := q.Get("state"), q.Get("code")
		switch {
		case q.Get("error") != "":
			deps.GitHubOAuth.Abandon(state)
			redirectSetupError(w, r, setupErrAccessDenied)

			return
		case code == "":
			deps.GitHubOAuth.Abandon(state)
			redirectSetupError(w, r, setupErrInvalidState)

			return
		}

		var claimed *settings.GitHubApp
		_, err := deps.GitHubOAuth.FinishHeld(r.Context(), state, code,
			func(ctx context.Context, _ string, save func(context.Context) error) error {
				var err error
				claimed, err = claimBoardForGitHub(ctx, deps, secret, save)

				return err
			})
		if err != nil {
			slog.Warn("setup: the GitHub sign-in did not finish", "error", errorChain(err))
			redirectSetupError(w, r, setupErrorFor(githubForge, err))

			return
		}

		ctx := context.WithoutCancel(r.Context())
		if !signInClaimedOwner(ctx, w, r, deps, githubForge) {
			return
		}

		hookSet := claimed == nil || !claimed.WebhookRequested || setClaimedAppWebhook(ctx, deps, *claimed)
		err = saveSignInInstallations(ctx, deps, deps.GitHubOAuth.Epoch())
		_ = rebuildSources(ctx, deps)
		if err != nil {
			redirectSetupError(w, r, setupErrInstallationsUnavailable)

			return
		}

		redirectAppCreated(w, r, oauth.ReturnSetup, hookSet, GitHubAppApplied{})
	}
}

// setClaimedAppWebhook points the webhook of the App that came with the claim
// at this board and saves its secret, and reports whether it is set.
func setClaimedAppWebhook(ctx context.Context, deps Deps, app settings.GitHubApp) bool {
	if set, _ := setAppWebhook(ctx, deps, &app); !set {
		return false
	}
	if err := deps.SettingsStore.SaveGitHubApp(ctx, app); err != nil {
		slog.Warn("setup: the webhook was set but could not be saved", "error", errorChain(err))

		return false
	}

	return true
}

// claimBoardForGitHub makes the holder the owner, saves the App kept aside for
// the hold, stores the sign-in and turns sign-in by GitHub on. It returns that
// App, nil when the board used one it had. On an error the board has no owner
// and no new App.
func claimBoardForGitHub(ctx context.Context, deps Deps, secret string, save func(context.Context) error) (*settings.GitHubApp, error) {
	// The board may be claimed by now: the browser leaving mustn't stop halfway.
	ctx = context.WithoutCancel(ctx)

	userID, err := deps.AuthService.ClaimByForge(ctx, secret)
	if err != nil {
		return nil, fmt.Errorf("api: claim the board: %w", err)
	}

	app, entered := deps.heldApp.get(secret)
	if entered {
		err = replaceWithHeldApp(ctx, deps, app)
	}
	stored := false
	if err == nil {
		err = save(ctx)
		stored = err == nil
	}
	if err == nil {
		err = deps.SettingsStore.SetSignIn(ctx, githubForge, true)
	}
	if err == nil {
		setAuthActor(ctx, "owner")
		if !entered {
			return nil, nil
		}

		return &app, nil
	}

	undo := []error{err, deps.AuthStore.UndoForgeClaim(ctx, userID)}
	// A link kept from before a reset stays unless this sign-in replaced it.
	if stored {
		undo = append(undo, deps.SettingsStore.DeleteOAuthToken(ctx, githubForge))
	}
	if entered {
		_, removeErr := RemoveGitHubApp(ctx, deps)
		undo = append(undo, removeErr)
	}

	return nil, fmt.Errorf("api: claim the board: %w", errors.Join(undo...))
}

// replaceWithHeldApp saves and applies app. A link granted to a saved App that
// can't be read is no way in, so it goes first and does not stand in the way.
func replaceWithHeldApp(ctx context.Context, deps Deps, app settings.GitHubApp) error {
	_, _, err := deps.SettingsStore.GitHubApp(ctx)
	if errors.Is(err, settings.ErrGitHubAppUnreadable) {
		if err := deps.SettingsStore.DeleteOAuthToken(ctx, githubForge); err != nil {
			return fmt.Errorf("api: remove the old sign-in: %w", err)
		}
	}
	if err := deps.SettingsStore.SaveGitHubApp(ctx, app); err != nil {
		return fmt.Errorf("api: save the GitHub App: %w", err)
	}
	if _, err := ApplyGitHubApp(ctx, deps); err != nil {
		return fmt.Errorf("api: apply the GitHub App: %w", err)
	}

	return nil
}
