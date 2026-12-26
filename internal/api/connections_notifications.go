package api

import (
	"context"
	"encoding/json"
	"fmt"
	"net/http"
	"net/url"
	"strings"

	"github.com/alrayyes/forge-dashboard/internal/oauth"
)

// refusedForGrant is true for Forgejo's answer to a sign-in whose scopes differ
// from its grant's. It has no error code of its own, so the description is what
// tells it from any other server error.
func refusedForGrant(forge string, q url.Values) bool {
	return forge == forgejoForge && q.Get("error") == "server_error" &&
		strings.Contains(q.Get("error_description"), "a grant exists")
}

// refusedSignIn ends the attempt Forgejo refused and returns where it goes back
// to, with the error to say. Only a live attempt records anything or is told of
// the grant.
func refusedSignIn(ctx context.Context, deps Deps, state string) (oauth.ReturnTo, string) {
	if to, live := deps.ForgejoOAuth.Refused(ctx, state, ""); live {
		return to, setupErrGrantExists
	}

	return deps.ForgejoOAuth.Abandon(state), setupErrAccessDenied
}

// forgejoNotificationsRequest matches components.schemas.ForgejoNotificationsRequest.
type forgejoNotificationsRequest struct {
	TurnOn *bool `json:"turnOn"`
}

// handleForgejoNotificationsTurnOn answers
// PUT /api/v1/connections/forgejo/notifications. It only records the intent:
// the next sign-in after the link is rejected asks for the scope.
func handleForgejoNotificationsTurnOn(deps Deps) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		var req forgejoNotificationsRequest
		if err := json.NewDecoder(r.Body).Decode(&req); err != nil || req.TurnOn == nil {
			writeJSON(w, http.StatusBadRequest, errorBody("request body must be JSON with turnOn"))

			return
		}

		creds, err := loadSettings(r.Context(), deps.SettingsStore)
		if err != nil {
			serverError(w, r, err, "could not read the settings")

			return
		}

		clientID, err := deps.SettingsStore.OAuthClientID(r.Context(), forgejoForge)
		if err != nil {
			serverError(w, r, err, "could not read the settings")

			return
		}

		if creds.ForgejoURL == "" || clientID == "" {
			writeJSON(w, http.StatusBadRequest, errorBody("no Forgejo is connected"))

			return
		}

		if err := deps.SettingsStore.SetForgejoNotificationTurnOn(r.Context(), creds.ForgejoURL, clientID, *req.TurnOn); err != nil {
			serverError(w, r, err, "could not save the setting")

			return
		}

		w.WriteHeader(http.StatusNoContent)
	}
}

// forgejoNotificationsOn says whether the connected link can read
// notifications.
func forgejoNotificationsOn(ctx context.Context, deps Deps, instance string, connected bool) (bool, error) {
	if !connected || instance == "" {
		return false, nil
	}

	clientID, err := deps.SettingsStore.OAuthClientID(ctx, forgejoForge)
	if err != nil {
		return false, fmt.Errorf("reading the Forgejo client: %w", err)
	}

	access, err := deps.SettingsStore.ForgejoNotificationAccess(ctx, instance, clientID)
	if err != nil {
		return false, fmt.Errorf("reading what the Forgejo sign-in asked for: %w", err)
	}

	return access.Granted, nil
}
