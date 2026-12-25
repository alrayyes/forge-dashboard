package api

import (
	"context"
	"errors"
	"log/slog"
	"net/http"

	"github.com/alrayyes/forge-dashboard/internal/dashboard"
	"github.com/alrayyes/forge-dashboard/internal/settings"
)

// authMethodsResponse matches components.schemas.AuthMethods.
type authMethodsResponse struct {
	Passkey          bool              `json:"passkey"`
	RegistrationOpen bool              `json:"registrationOpen"`
	OAuth            []authMethodForge `json:"oauth"`
}

// authMethodForge matches components.schemas.AuthMethodForge. It names no host,
// login or account id: the page needs a button, not the account behind it.
type authMethodForge struct {
	Forge string `json:"forge"`
	Label string `json:"label"`
	Icon  string `json:"icon"`
}

// signInForges are the forges that can offer a sign-in, in the order the page
// draws them. Label is the display name and Icon the token the web maps to a
// brand mark.
var signInForges = []authMethodForge{
	{Forge: string(dashboard.ForgeGitHub), Label: "GitHub", Icon: "github"},
	{Forge: string(dashboard.ForgeForgejo), Label: "Forgejo", Icon: "forgejo"},
}

// handleAuthMethods answers GET /api/v1/auth/methods for a visitor with no
// session. While registration is open it lists no forge, so a forge sign-in can
// never stand in for the first passkey.
func handleAuthMethods(deps Deps) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Cache-Control", "no-store")

		passkey, err := deps.AuthService.HasPasskey(r.Context())
		if err != nil {
			serverError(w, r, err, "could not read the sign-in methods")

			return
		}
		owned, err := deps.AuthService.HasOwner(r.Context())
		if err != nil {
			serverError(w, r, err, "could not read the sign-in methods")

			return
		}

		forges := []authMethodForge{}
		if owned {
			forges = offeredForges(r.Context(), deps)
		}
		writeJSON(w, http.StatusOK, authMethodsResponse{Passkey: passkey, RegistrationOpen: !owned, OAuth: forges})
	}
}

// offeredForges lists the forges that are linked, have their account id
// recorded and that the owner opted in to sign-in with (decision D1 on #6648).
func offeredForges(ctx context.Context, deps Deps) []authMethodForge {
	out := []authMethodForge{}

	for _, f := range signInForges {
		if _, ok := signInLink(ctx, deps, f.Forge); ok {
			out = append(out, f)
		}
	}

	return out
}

// signInLink says whether forge can be signed in with: linked, its account id
// recorded and the owner opted in. It returns the instance the link names,
// empty on GitHub.
func signInLink(ctx context.Context, deps Deps, forge string) (string, bool) {
	instance, id, ok := signInAccount(ctx, deps, forge)

	return instance, ok && id != 0
}

// signInAccount is the link signInLink checks, with the account id it holds.
// ok is false when the forge is not opted in or not linked.
func signInAccount(ctx context.Context, deps Deps, forge string) (instance string, id int64, ok bool) {
	if deps.SettingsStore == nil {
		return "", 0, false
	}

	on, err := deps.SettingsStore.SignInEnabled(ctx, forge)
	if err != nil {
		slog.Warn("auth methods: reading a forge's sign-in opt-in failed", "forge", forge, "err", err)

		return "", 0, false
	}

	if !on {
		return "", 0, false
	}

	instance, id, err = deps.SettingsStore.LinkedAccount(ctx, forge)
	if err != nil {
		if !errors.Is(err, settings.ErrNotFound) {
			slog.Warn("auth methods: reading a forge link failed", "forge", forge, "err", err)
		}

		return "", 0, false
	}

	return instance, id, true
}
