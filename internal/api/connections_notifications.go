package api

import (
	"context"
	"encoding/json"
	"fmt"
	"log/slog"
	"net/http"
	"net/url"
	"strings"
)

// refusedForGrant is true for Forgejo's answer to a sign-in whose scopes differ
// from its grant's. It has no error code of its own, so the description is what
// tells it from any other server error.
func refusedForGrant(forge string, q url.Values) bool {
	return forge == forgejoForge && q.Get("error") == "server_error" &&
		strings.Contains(q.Get("error_description"), "a grant exists")
}

// dropRefusedTurnOn forgets a turn-on whose fourth scope the forge refused on a
// link that needs a new sign-in. Keeping it would ask for four scopes, and be
// refused, every time. On a healthy link it is kept: the owner has only not
// revoked the grant yet.
func dropRefusedTurnOn(ctx context.Context, deps Deps) {
	stale, err := deps.SettingsStore.OAuthNeedsSignIn(ctx, forgejoForge)
	if err != nil || !stale {
		return
	}

	creds, err := loadSettings(ctx, deps.SettingsStore)
	if err == nil && creds.ForgejoURL != "" {
		err = deps.SettingsStore.SetForgejoNotificationTurnOn(ctx, creds.ForgejoURL, false)
	}

	if err != nil {
		slog.Warn("forgejo sign-in: could not drop the refused turn-on", "error", err)
	}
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

		if creds.ForgejoURL == "" {
			writeJSON(w, http.StatusBadRequest, errorBody("no Forgejo is connected"))

			return
		}

		if err := deps.SettingsStore.SetForgejoNotificationTurnOn(r.Context(), creds.ForgejoURL, *req.TurnOn); err != nil {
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

	access, err := deps.SettingsStore.ForgejoNotificationAccess(ctx, instance)
	if err != nil {
		return false, fmt.Errorf("reading what the Forgejo sign-in asked for: %w", err)
	}

	return access.Granted, nil
}
