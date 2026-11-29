package api

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"strings"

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
}

// maxClientIDLen caps the Client ID an owner can name.
const maxClientIDLen = 256

// ConnectionAuthorizeResponse matches components.schemas.ConnectionAuthorizeResponse.
type connectionAuthorizeResponse struct {
	AuthorizeURL string `json:"authorizeUrl"`
}

// forgejoStartProblem names the first field of a start request that is
// unusable, with why, or returns an empty message when both are fine.
func forgejoStartProblem(deps Deps, clientID, raw string) (field, msg string) {
	if len(clientID) > maxClientIDLen {
		return "clientId", "clientId is too long"
	}

	// A Client ID the owner names wins; without one the server's own client
	// is used, and without that there is nothing to sign in with.
	if clientID == "" && !deps.ForgejoOAuth.Configured() {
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

		var req startForgejoConnectionRequest
		if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
			writeJSON(w, http.StatusBadRequest, errorBody("request body must be JSON with an instanceUrl"))

			return
		}

		to, ok := returnTarget(req.ReturnTo)
		if !ok {
			writeJSON(w, http.StatusBadRequest, fieldErrorBody("returnTo", returnToProblem))

			return
		}

		raw := strings.TrimSpace(req.InstanceURL)

		clientID, err := forgejoClientID(r.Context(), deps, strings.TrimSpace(req.ClientID), raw)
		if err != nil {
			writeJSON(w, http.StatusInternalServerError, errorBody("could not read the connection"))

			return
		}

		if field, msg := forgejoStartProblem(deps, clientID, raw); msg != "" {
			writeJSON(w, http.StatusBadRequest, fieldErrorBody(field, msg))

			return
		}

		if clientID != "" {
			writeJSON(w, http.StatusOK, connectionAuthorizeResponse{AuthorizeURL: deps.ForgejoOAuth.BeginPublic(raw, clientID, to)})

			return
		}

		writeJSON(w, http.StatusOK, connectionAuthorizeResponse{AuthorizeURL: deps.ForgejoOAuth.Begin(raw, to)})
	}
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

		var creds settings.Credentials

		_, _, err := deps.ForgejoOAuth.FinishWith(r.Context(), state, code, func(ctx context.Context, link oauth.Link) error {
			var saveErr error
			creds, saveErr = saveForgejoLink(ctx, deps.SettingsStore, link)

			return saveErr
		})
		if err != nil {
			redirectSignInError(w, r, to, forgejoForge, setupErrorFor(forgejoForge, err))

			return
		}

		deps.Service.Ensure(deps.AppContext, deps.BuildSources(creds))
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
// one write, and returns those settings. On any error nothing has changed.
func saveForgejoLink(ctx context.Context, store *settings.Store, link oauth.Link) (settings.Credentials, error) {
	creds, err := loadSettings(ctx, store)
	if err != nil {
		return creds, err
	}

	// A pasted token was issued by the instance saved with it. Pointing the
	// settings at another one would pair that token with a host it was never
	// meant for, and send it there once the link is gone.
	if creds.ForgejoToken != "" && !sameInstance(creds.ForgejoURL, link.Instance) {
		creds.ForgejoToken = ""
	}

	creds.ForgejoURL, creds.ForgejoUsername = link.Instance, link.Account
	stored := settings.OAuthLink{Forge: forgejoForge, Instance: link.Instance, ClientID: link.ClientID, Token: link.Token}

	if err := store.SaveOAuthLink(ctx, stored, creds); err != nil {
		return creds, fmt.Errorf("api: save the link: %w", err)
	}

	return creds, nil
}

// handleForgejoConnectionDelete answers DELETE /api/v1/connections/forgejo.
func handleForgejoConnectionDelete(deps Deps) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		var err error
		if deps.ForgejoOAuth != nil {
			err = deps.ForgejoOAuth.Disconnect(r.Context())
		} else {
			// No OAuth client is configured any more, but a pair saved while
			// there was one still has to be removable.
			err = deps.SettingsStore.DeleteOAuthToken(r.Context(), forgejoForge)
		}

		if err != nil {
			writeJSON(w, http.StatusInternalServerError, errorBody("could not disconnect"))

			return
		}

		creds, err := deps.SettingsStore.Get(r.Context())
		if errors.Is(err, settings.ErrNotFound) {
			w.WriteHeader(http.StatusNoContent)

			return
		}

		if err != nil {
			writeJSON(w, http.StatusInternalServerError, errorBody("could not load existing settings"))

			return
		}

		// With a pasted token saved, the dashboard goes back to it and needs the
		// instance. Without one, the URL and name only belonged to the link.
		if !fallsBackToPastedToken(creds) {
			creds.ForgejoURL, creds.ForgejoUsername, creds.ForgejoToken = "", "", ""
			if err := deps.SettingsStore.Set(r.Context(), creds); err != nil {
				writeJSON(w, http.StatusInternalServerError, errorBody("could not save settings"))

				return
			}
		}

		deps.Service.Ensure(deps.AppContext, deps.BuildSources(creds))
		w.WriteHeader(http.StatusNoContent)
	}
}

// addOAuthStatus fills in the two OAuth fields of resp. It answers 500 itself
// and returns false when the store can't say.
func addOAuthStatus(ctx context.Context, w http.ResponseWriter, deps Deps, resp *SettingsResponse) bool {
	connected, err := deps.SettingsStore.HasOAuthToken(ctx, forgejoForge)
	if err != nil {
		writeJSON(w, http.StatusInternalServerError, errorBody("could not read the connection"))

		return false
	}

	githubConnected, err := deps.SettingsStore.HasOAuthToken(ctx, githubForge)
	if err != nil {
		writeJSON(w, http.StatusInternalServerError, errorBody("could not read the connection"))

		return false
	}

	resp.ForgejoOAuthConfigured = deps.ForgejoOAuth.Configured()
	resp.ForgejoOAuthConnected = connected
	resp.GitHubOAuthConfigured = deps.GitHubOAuth.Configured()
	resp.GitHubOAuthConnected = githubConnected
	resp.GitHubLogin = githubLogin(ctx, deps, githubConnected)

	return true
}

// keepsLinkedInstance answers 400 itself, and returns false, when a save would
// move a linked account's instance. The token belongs to the instance it was
// granted by; it must never be sent to another address.
func keepsLinkedInstance(ctx context.Context, w http.ResponseWriter, deps Deps, existing, merged settings.Credentials) bool {
	if merged.ForgejoURL == existing.ForgejoURL {
		return true
	}

	connected, err := deps.SettingsStore.HasOAuthToken(ctx, forgejoForge)
	if err != nil {
		writeJSON(w, http.StatusInternalServerError, errorBody("could not read the connection"))

		return false
	}

	if connected {
		writeJSON(w, http.StatusBadRequest, fieldErrorBody("forgejoUrl", "forgejoUrl can't change while a Forgejo account is connected; disconnect it first"))

		return false
	}

	return true
}

// disconnectKeepsPastedToken is whether unlinking an account leaves a pasted
// token in use (ticket #3951's fifth criterion). The one place to change if the
// owner decides there is no fallback: false makes Disconnect clear the token
// along with the URL and name.
const disconnectKeepsPastedToken = true

func fallsBackToPastedToken(creds settings.Credentials) bool {
	return disconnectKeepsPastedToken && creds.ForgejoToken != ""
}

// sameInstance compares two instance addresses the way the OAuth code stores
// them, without a trailing slash.
func sameInstance(a, b string) bool {
	return strings.TrimSuffix(a, "/") == strings.TrimSuffix(b, "/")
}

// githubLogin is the linked account's login, asked only when a pair is on file.
func githubLogin(ctx context.Context, deps Deps, connected bool) string {
	if !connected {
		return ""
	}

	return deps.GitHubOAuth.Login(ctx)
}
