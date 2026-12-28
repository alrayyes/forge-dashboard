package api

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"strings"

	"github.com/alrayyes/forge-dashboard/internal/auth"
	"github.com/alrayyes/forge-dashboard/internal/oauth"
	"github.com/alrayyes/forge-dashboard/internal/settings"
)

// forgejoForge is the key of Forgejo's row in the OAuth token store.
const forgejoForge = "forgejo"

// maxInstanceURLLen caps the instance URL a sign-in can start against.
const maxInstanceURLLen = 2048

// StartForgejoConnectionRequest matches components.schemas.StartForgejoConnectionRequest.
type startForgejoConnectionRequest struct {
	InstanceURL string `json:"instanceUrl"`
	ClientID    string `json:"clientId"`
	// ReturnTo is the page the sign-in goes back to; see returnTarget.
	ReturnTo *string `json:"returnTo"`
	// TurnOnNotifications asks this sign-in for the notification scope too.
	TurnOnNotifications bool `json:"turnOnNotifications"`
}

// maxClientIDLen caps the Client ID an owner can name.
const maxClientIDLen = 256

// ConnectionAuthorizeResponse matches components.schemas.ConnectionAuthorizeResponse.
type connectionAuthorizeResponse struct {
	AuthorizeURL string `json:"authorizeUrl"`
}

// forgejoStartProblem names the first field of a start request that is
// unusable, with why, or returns an empty message when both are fine.
func forgejoStartProblem(clientID, raw string) (field, msg string) {
	if len(clientID) > maxClientIDLen {
		return "clientId", "clientId is too long"
	}

	if clientID == "" {
		return "clientId", "clientId is the Client ID of the app you created on your Forgejo"
	}

	if raw == "" || len(raw) > maxInstanceURLLen {
		return "instanceUrl", "instanceUrl must be the address of your Forgejo"
	}

	return "instanceUrl", forgejoURLProblem("instanceUrl", raw)
}

// forgejoClientID is the public client a start uses: the one the owner named,
// else, when signing in again to the linked instance, the one that link was
// granted to. A client id is never carried to another address.
func forgejoClientID(ctx context.Context, deps Deps, named, instance string) (string, error) {
	if named != "" || instance == "" {
		return named, nil
	}

	id, err := deps.ForgejoOAuth.LinkedClientID(ctx, instance)
	if err != nil {
		return "", fmt.Errorf("api: read the linked client: %w", err)
	}

	return id, nil
}

// handleForgejoConnectionStart answers POST /api/v1/connections/forgejo.
func handleForgejoConnectionStart(deps Deps) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Cache-Control", "no-store")

		if deps.ForgejoOAuth == nil {
			writeJSON(w, http.StatusBadRequest, errorBody("this server cannot link a Forgejo account"))

			return
		}

		start, ok := readForgejoStart(w, r, deps)
		if !ok {
			return
		}

		authorizeURL, err := deps.ForgejoOAuth.BeginPublic(r.Context(), start.instance, start.clientID, start.to, start.turnOn)
		if err != nil {
			serverError(w, r, err, "could not start the sign-in")

			return
		}

		writeJSON(w, http.StatusOK, connectionAuthorizeResponse{AuthorizeURL: authorizeURL})
	}
}

type forgejoStart struct {
	instance, clientID string
	to                 oauth.ReturnTo
	turnOn             bool
}

// readForgejoStart reads and checks a start request. It answers the request
// itself and returns false when that is no good.
func readForgejoStart(w http.ResponseWriter, r *http.Request, deps Deps) (forgejoStart, bool) {
	var req startForgejoConnectionRequest
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		writeJSON(w, http.StatusBadRequest, errorBody("request body must be JSON with an instanceUrl"))

		return forgejoStart{}, false
	}

	// Like the route that records a turn-on, this is for the browser alone.
	if _, session := auth.SessionToken(r); req.TurnOnNotifications && !session {
		writeJSON(w, http.StatusForbidden, errorBody("turnOnNotifications is for a signed-in browser session, not an API token"))

		return forgejoStart{}, false
	}

	to, ok := returnTarget(req.ReturnTo)
	if !ok {
		writeJSON(w, http.StatusBadRequest, fieldErrorBody("returnTo", returnToProblem))

		return forgejoStart{}, false
	}

	raw := strings.TrimSpace(req.InstanceURL)

	clientID, err := forgejoClientID(r.Context(), deps, strings.TrimSpace(req.ClientID), raw)
	if err != nil {
		serverError(w, r, err, "could not read the connection")

		return forgejoStart{}, false
	}

	if field, msg := forgejoStartProblem(clientID, raw); msg != "" {
		writeJSON(w, http.StatusBadRequest, fieldErrorBody(field, msg))

		return forgejoStart{}, false
	}

	return forgejoStart{instance: raw, clientID: clientID, to: to, turnOn: req.TurnOnNotifications}, true
}

// handleForgejoConnectionCallback answers GET /api/v1/connections/forgejo/callback.
// Whatever goes wrong, the answer is fixed text: the query and the forge's own
// error are never echoed, and nothing here logs a code or a token.
func handleForgejoConnectionCallback(deps Deps) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		// The query holds a one-time code; no cache keeps it or the answer.
		w.Header().Set("Cache-Control", "no-store")

		if deps.ForgejoOAuth == nil {
			writeJSON(w, http.StatusBadRequest, errorBody("this server cannot link a Forgejo account"))

			return
		}

		q := r.URL.Query()
		state, code := q.Get("state"), q.Get("code")

		switch {
		case refusedForGrant(forgejoForge, q):
			to, code := refusedSignIn(r.Context(), deps, state)
			redirectSignInError(w, r, to, forgejoForge, code)

			return
		case q.Get("error") != "":
			redirectSignInError(w, r, deps.ForgejoOAuth.Abandon(state), forgejoForge, setupErrAccessDenied)

			return
		case state == "" || code == "":
			redirectSignInError(w, r, deps.ForgejoOAuth.Abandon(state), forgejoForge, setupErrInvalidState)

			return
		}

		// A forge may retire the earlier refresh token as soon as it exchanges a
		// new code. Settings that can't be read are found out before that.
		if _, err := loadSettings(r.Context(), deps.SettingsStore); err != nil {
			redirectSignInError(w, r, deps.ForgejoOAuth.Abandon(state), forgejoForge, setupErrSaveFailed)

			return
		}

		// Read before FinishWith, which uses the attempt up.
		to := deps.ForgejoOAuth.ReturnFor(state)

		// Saving a link to another instance deletes rows the running pass writes.
		release := func() {}
		defer func() { release() }()

		_, _, err := deps.ForgejoOAuth.FinishWith(r.Context(), state, code, func(ctx context.Context, link oauth.Link) error {
			release = deps.Service.HoldAccessWatch()

			return saveForgejoLink(ctx, deps.SettingsStore, link)
		})
		if err != nil {
			redirectSignInError(w, r, to, forgejoForge, setupErrorFor(forgejoForge, err))

			return
		}

		// The link is saved and nothing else will rebuild: the browser leaving mustn't stop it.
		_ = rebuildSources(context.WithoutCancel(r.Context()), deps)
		redirectSignedIn(w, r, to)
	}
}

// loadSettings is the saved settings, empty when none were ever saved.
func loadSettings(ctx context.Context, store *settings.Store) (settings.Credentials, error) {
	creds, err := store.Get(ctx)
	if err != nil && !errors.Is(err, settings.ErrNotFound) {
		return creds, fmt.Errorf("api: load settings: %w", err)
	}

	return creds, nil
}

// saveForgejoLink stores a finished sign-in with the settings that name it, in
// one write. On any error nothing has changed.
func saveForgejoLink(ctx context.Context, store *settings.Store, link oauth.Link) error {
	stored := settings.ForgejoLink{Instance: link.Instance, Account: link.Account, AccountID: link.AccountID, AvatarURL: link.AvatarURL, ClientID: link.ClientID, Notifications: link.Notifications, Token: link.Token}

	if err := store.SaveForgejoLink(ctx, stored); err != nil {
		return fmt.Errorf("api: save the link: %w", err)
	}

	return nil
}

// handleForgejoConnectionDelete answers DELETE /api/v1/connections/forgejo. It
// removes everything saved for Forgejo, however it was configured. Forgejo has
// no revocation endpoint, so the grant stays on the instance.
func handleForgejoConnectionDelete(deps Deps) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		// With no OAuth client there is no connection to end, only what is saved.
		end := endLink(removeOnly)
		if deps.ForgejoOAuth != nil {
			end = deps.ForgejoOAuth.DisconnectWith
		}

		if err := disconnect(r.Context(), deps, forgejoForge, end); err != nil {
			if writeWayInRefusal(r.Context(), w, deps, forgejoForge, err) {
				return
			}
			serverError(w, r, err, "could not disconnect")

			return
		}

		w.WriteHeader(http.StatusNoContent)
	}
}

// addOAuthStatus fills in the two OAuth fields of resp. It answers 500 itself
// and returns false when the store can't say.
func addOAuthStatus(w http.ResponseWriter, r *http.Request, deps Deps, resp *SettingsResponse) bool {
	ctx := r.Context()
	connected, err := deps.SettingsStore.HasOAuthToken(ctx, forgejoForge)
	if err != nil {
		serverError(w, r, err, "could not read the connection")

		return false
	}

	githubConnected, err := deps.SettingsStore.HasOAuthToken(ctx, githubForge)
	if err != nil {
		serverError(w, r, err, "could not read the connection")

		return false
	}

	forgejoNeedsSignIn, err := deps.SettingsStore.OAuthNeedsSignIn(ctx, forgejoForge)
	if err != nil {
		serverError(w, r, err, "could not read the connection")

		return false
	}

	githubNeedsSignIn, err := deps.SettingsStore.OAuthNeedsSignIn(ctx, githubForge)
	if err != nil {
		serverError(w, r, err, "could not read the connection")

		return false
	}

	resp.ForgejoSignInEnabled, resp.GitHubSignInEnabled, err = signInOptIns(ctx, deps)
	if err != nil {
		serverError(w, r, err, "could not read the connection")

		return false
	}

	resp.ForgejoOAuthNeedsSignIn = forgejoNeedsSignIn
	resp.GitHubOAuthNeedsSignIn = githubNeedsSignIn
	resp.ForgejoOAuthConnected = connected
	if !connected {
		resp.ForgejoLogin = ""
		// Nothing is read from a kept address, so nothing is being skipped.
		resp.ForgejoSkippedAvatarHosts = []string{}
	}
	resp.ForgejoNotifications, err = forgejoNotificationsOn(ctx, deps, resp.ForgejoURL, connected)
	if err != nil {
		serverError(w, r, err, "could not read the connection")

		return false
	}

	resp.GitHubOAuthConfigured = deps.GitHubOAuth.Configured()
	resp.GitHubOAuthConnected = githubConnected
	resp.GitHubLogin = githubLogin(ctx, deps, githubConnected)
	resp.ForgejoAvatarURL, resp.GitHubAvatarURL = linkedAvatars(ctx, deps, connected, githubConnected)

	return true
}

// keepsLinkedInstance refuses a save that would move a linked account's
// instance. The token belongs to the instance it was granted by; it must never
// be sent to another address.
func keepsLinkedInstance(existing, merged settings.Credentials, linked bool) error {
	if linked && merged.ForgejoURL != existing.ForgejoURL {
		return &settingsRejection{
			field:   "forgejoUrl",
			message: "forgejoUrl can't change while a Forgejo account is connected; disconnect it first",
		}
	}

	return nil
}

// githubLogin is the linked account's login, asked only when a pair is on file.
func githubLogin(ctx context.Context, deps Deps, connected bool) string {
	if !connected {
		return ""
	}

	return deps.GitHubOAuth.Login(ctx)
}
