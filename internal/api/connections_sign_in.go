package api

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"log/slog"
	"net/http"
	"slices"

	"github.com/alrayyes/forge-dashboard/internal/settings"
)

// signInRequest matches components.schemas.ConnectionSignInRequest. Enabled is
// a pointer so a body that leaves it out is told apart from one that says false.
type signInRequest struct {
	Enabled *bool `json:"enabled"`
}

// handleConnectionSignIn answers PUT /api/v1/connections/{forge}/sign-in: the
// owner's opt-in to signing in to the dashboard with the account linked for
// that forge (#6648, decision D1). It is reached by a browser session only,
// never by an API token, since it widens who can open the dashboard.
func handleConnectionSignIn(deps Deps) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		forge := r.PathValue("forge")
		if !slices.ContainsFunc(signInForges, func(f authMethodForge) bool { return f.Forge == forge }) {
			writeJSON(w, http.StatusNotFound, errorBody("no such forge"))

			return
		}

		var req signInRequest
		if err := json.NewDecoder(r.Body).Decode(&req); err != nil || req.Enabled == nil {
			writeJSON(w, http.StatusBadRequest, fieldErrorBody("enabled", "must be true or false"))

			return
		}

		if !*req.Enabled && lastWayIn(r.Context(), deps, forge) {
			writeJSON(w, http.StatusConflict, errorBody("register a passkey first: this is the only way to sign in"))

			return
		}

		switch err := deps.SettingsStore.SetSignIn(r.Context(), forge, *req.Enabled); {
		case errors.Is(err, settings.ErrNotFound):
			writeJSON(w, http.StatusNotFound, errorBody("that forge is not connected"))
		case errors.Is(err, settings.ErrAccountNotRecorded):
			writeJSON(w, http.StatusConflict, errorBody("reconnect this forge first: its account was not recorded"))
		case err != nil:
			slog.Error("saving the sign-in opt-in failed", "forge", forge, "err", err)
			writeJSON(w, http.StatusInternalServerError, errorBody("could not save the sign-in setting"))
		default:
			w.WriteHeader(http.StatusNoContent)
		}
	}
}

// signInOptIns reads the owner's opt-in for both forges, for the Settings reads.
func signInOptIns(ctx context.Context, deps Deps) (forgejo, github bool, err error) {
	forgejo, err = deps.SettingsStore.SignInEnabled(ctx, forgejoForge)
	if err != nil {
		return false, false, fmt.Errorf("reading the Forgejo sign-in opt-in: %w", err)
	}

	github, err = deps.SettingsStore.SignInEnabled(ctx, githubForge)
	if err != nil {
		return false, false, fmt.Errorf("reading the GitHub sign-in opt-in: %w", err)
	}

	return forgejo, github, nil
}

// lastWayIn says whether turning forge's sign-in off would leave no way to log
// in: it is on now, no other forge is on and no passkey is registered. A
// failed read counts as not the last way, so the owner is never stuck behind a
// guard that can't tell.
func lastWayIn(ctx context.Context, deps Deps, forge string) bool {
	if _, on := signInLink(ctx, deps, forge); !on {
		return false
	}

	for _, f := range signInForges {
		if f.Forge == forge {
			continue
		}
		if _, other := signInLink(ctx, deps, f.Forge); other {
			return false
		}
	}

	registered, err := deps.AuthService.HasAnyRegisteredUser(ctx)
	if err != nil {
		slog.Warn("sign-in guard: reading the registered passkeys failed", "err", err)
		recordAuthFailure(ctx, deps, stepSignInGuard, forge, authError)

		return false
	}

	return !registered
}
