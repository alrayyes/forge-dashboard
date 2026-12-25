package api

import (
	"errors"
	"fmt"
	"net/http"
	"time"

	"github.com/alrayyes/forge-dashboard/internal/auth"
)

// SessionUser matches components.schemas.SessionUser in api/openapi.yaml.
type SessionUser struct {
	Username    string `json:"username"`
	DisplayName string `json:"displayName"`
	Kind        string `json:"kind"`
	// SignedInWith is the label of the forge a forge session started with.
	SignedInWith string `json:"signedInWith,omitempty"`
}

func sessionUserOf(u *auth.User, kind auth.SessionKind) SessionUser {
	return SessionUser{Username: u.Username, DisplayName: u.DisplayName, Kind: string(kind)}
}

// sessionKindOf is how the request authenticated: an API token counts as a
// passkey session.
func sessionKindOf(r *http.Request, store *auth.Store) (auth.SessionKind, error) {
	token, ok := auth.SessionToken(r)
	if !ok {
		return auth.SessionPasskey, nil
	}

	kind, err := store.SessionKind(r.Context(), token)
	if err != nil {
		return "", fmt.Errorf("api: read the session kind: %w", err)
	}

	return kind, nil
}

// forgeLabel is the name a forge is shown under, "" for one not known.
func forgeLabel(forge string) string {
	for _, f := range signInForges {
		if f.Forge == forge {
			return f.Label
		}
	}

	return ""
}

func handleRegisterBegin(svc *auth.Service) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		creation, err := svc.BeginRegistration(r.Context(), auth.SetupPass(r))
		if err != nil {
			if writeSetupRequired(w, err) {
				return
			}
			if errors.Is(err, auth.ErrSetupHeld) {
				writeSetupHeld(w, time.Time{})

				return
			}
			if errors.Is(err, auth.ErrRegistrationClosed) {
				writeJSON(w, http.StatusForbidden, errorBody("registration is closed"))

				return
			}
			serverError(w, r, err, "could not start registration")

			return
		}
		writeJSON(w, http.StatusOK, creation)
	}
}

// registrationStatusResponse matches components.schemas.RegistrationStatus.
type registrationStatusResponse struct {
	// Open is true only when nobody owns the instance, the one
	// moment POST /api/v1/auth/register/begin is allowed at all. The login page
	// uses this to decide whether to show the setup screen.
	Open bool `json:"open"`
	// Reset is true while a reset board waits for its new owner.
	Reset bool `json:"reset"`
	// SetupCodeRequired is true while this browser still has to enter the code.
	SetupCodeRequired bool `json:"setupCodeRequired"`
	// HeldUntil is when another browser's hold on setup ends.
	HeldUntil *time.Time `json:"heldUntil,omitempty"`
	// Holding is the forge this browser holds setup for.
	Holding string `json:"holding,omitempty"`
}

// handleRegistrationStatus is unauthenticated — a visitor deciding
// whether to show the setup screen has no session yet by
// definition.
func handleRegistrationStatus(svc *auth.Service, store *auth.Store) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		owned, err := svc.HasOwner(r.Context())
		if err != nil {
			serverError(w, r, err, "could not check registration status")

			return
		}
		reset, err := store.AwaitingSetup(r.Context())
		if err != nil {
			serverError(w, r, err, "could not check registration status")

			return
		}
		passed, err := store.HasSetupPass(r.Context(), auth.SetupPass(r), time.Now())
		if err != nil {
			serverError(w, r, err, "could not check registration status")

			return
		}
		resp := registrationStatusResponse{Open: !owned, Reset: reset, SetupCodeRequired: reset && !passed}
		if err := heldStatus(r, store, &resp); err != nil {
			serverError(w, r, err, "could not check registration status")

			return
		}
		writeJSON(w, http.StatusOK, resp)
	}
}

func handleRegisterFinish(deps Deps) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		u, err := deps.AuthService.FinishRegistration(r.Context(), r, auth.SetupPass(r))
		if err != nil {
			if writeSetupRequired(w, err) {
				return
			}
			if errors.Is(err, auth.ErrSetupHeld) {
				writeSetupHeld(w, time.Time{})

				return
			}
			if errors.Is(err, auth.ErrRegistrationClosed) {
				writeJSON(w, http.StatusForbidden, errorBody("registration is closed"))

				return
			}
			writeJSON(w, http.StatusBadRequest, errorBody("registration failed"))

			return
		}

		if auth.SetupPass(r) != "" {
			auth.ClearSetupCookie(w, auth.IsHTTPS(r))
		}
		startSession(w, r, deps, u)
	}
}

func handleLoginBegin(svc *auth.Service) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		assertion, err := svc.BeginLogin(r.Context())
		if err != nil {
			if errors.Is(err, auth.ErrNotFound) {
				writeJSON(w, http.StatusNotFound, errorBody("no passkey is registered yet"))

				return
			}
			serverError(w, r, err, "could not start login")

			return
		}
		writeJSON(w, http.StatusOK, assertion)
	}
}

func handleLoginFinish(deps Deps) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		u, err := deps.AuthService.FinishLogin(r.Context(), r)
		if err != nil {
			writeJSON(w, http.StatusBadRequest, errorBody("login failed"))

			return
		}

		startSession(w, r, deps, u)
	}
}

func startSession(w http.ResponseWriter, r *http.Request, deps Deps, u *auth.User) {
	token, err := deps.AuthService.CreateSession(r.Context())
	if err != nil {
		serverError(w, r, err, "could not start session")

		return
	}
	auth.SetSessionCookie(w, token, auth.IsHTTPS(r))
	setAuthActor(r.Context(), u.Username)

	// Start the Aggregator from whatever was last saved in Settings if the
	// process hasn't yet. It normally started at boot, and a settings save
	// rebuilds it, so a sign-in only fills a gap. Rebuilding here would cancel
	// a first refresh that is already running.
	warmUpAggregator(r.Context(), deps)

	writeJSON(w, http.StatusOK, sessionUserOf(u, auth.SessionPasskey))
}

func handleLogout(store *auth.Store) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		if token, ok := auth.SessionToken(r); ok {
			// Only a session that was still live is a sign-out worth an event.
			u, liveErr := store.UserForSession(r.Context(), token)
			if err := store.DeleteSession(r.Context(), token); err == nil && liveErr == nil {
				setAuthActor(r.Context(), u.Username)
				setAuthOutcome(r.Context(), authDone)
			}
		}
		auth.ClearSessionCookie(w, auth.IsHTTPS(r))
		w.WriteHeader(http.StatusNoContent)
	}
}

func handleGetSession(store *auth.Store) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		u, ok := auth.UserFromContext(r.Context())
		if !ok {
			writeJSON(w, http.StatusUnauthorized, errorBody("not authenticated"))

			return
		}

		kind, err := sessionKindOf(r, store)
		if errors.Is(err, auth.ErrNotFound) {
			writeJSON(w, http.StatusUnauthorized, errorBody("not authenticated"))

			return
		}
		if err != nil {
			serverError(w, r, err, "could not read session")

			return
		}

		res := sessionUserOf(u, kind)
		if token, ok := auth.SessionToken(r); ok && kind == auth.SessionForge {
			forge, err := store.SessionForgeName(r.Context(), token)
			if err != nil && !errors.Is(err, auth.ErrNotFound) {
				serverError(w, r, err, "could not read session")

				return
			}
			res.SignedInWith = forgeLabel(forge)
		}
		writeJSON(w, http.StatusOK, res)
	}
}

func errorBody(msg string) map[string]string {
	return map[string]string{"error": msg}
}

// fieldErrorBody is errorBody for a rejected input that belongs to one field
// of the request, named in `field` (#810).
func fieldErrorBody(field, msg string) map[string]string {
	return map[string]string{"error": msg, "field": field}
}
