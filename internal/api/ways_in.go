package api

import (
	"context"
	"errors"
	"log/slog"
	"net/http"

	"github.com/alrayyes/forge-dashboard/internal/auth"
	"github.com/alrayyes/forge-dashboard/internal/settings"
)

// The codes of components.schemas.Error for a refused change to the ways in.
const (
	codeLastWayIn        = "last_way_in"
	codeWaysUnreadable   = "ways_in_unreadable"
	messageLastWayIn     = "this is the only way to sign in: add a passkey or allow another account first"
	messageWaysUnreadble = "the other ways to sign in couldn't be read, so nothing was changed; try again"
)

// wireWaysIn lets each store ask the other what ways in remain, inside its own
// transaction. Without both, each refuses to take the last one it knows of.
func wireWaysIn(deps Deps) {
	if deps.AuthStore == nil || deps.SettingsStore == nil {
		return
	}
	deps.AuthStore.SetForgeSignIns(deps.SettingsStore.ForgeSignInAllowed)
	deps.SettingsStore.SetPasskeys(deps.AuthStore.PasskeyRegistered)
}

// writeWayInRefusal answers err when it says a change to the ways in was
// refused, and reports whether it did. forge is what an unreadable-ways event
// is recorded against, "" for none.
func writeWayInRefusal(ctx context.Context, w http.ResponseWriter, deps Deps, forge string, err error) bool {
	switch {
	case errors.Is(err, settings.ErrLastWayIn), errors.Is(err, auth.ErrLastCredential):
		writeJSON(w, http.StatusConflict, map[string]string{"error": messageLastWayIn, "code": codeLastWayIn})
	case errors.Is(err, settings.ErrPasskeyRequired), errors.Is(err, auth.ErrLastCredentialNeedsPasskey):
		auth.WritePasskeyRequired(w)
	case errors.Is(err, settings.ErrWaysUnreadable), errors.Is(err, auth.ErrWaysUnreadable):
		slog.WarnContext(ctx, "sign-in guard: reading the ways to sign in failed", "error", errorChain(err))
		recordAuthFailure(ctx, deps, stepSignInGuard, forge, authError)
		writeJSON(w, http.StatusServiceUnavailable, map[string]string{"error": messageWaysUnreadble, "code": codeWaysUnreadable})
	default:
		return false
	}

	return true
}
