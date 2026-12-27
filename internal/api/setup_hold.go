package api

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"log/slog"
	"mime"
	"net/http"
	"strconv"
	"strings"
	"time"

	"github.com/alrayyes/forge-dashboard/internal/auth"
	"github.com/alrayyes/forge-dashboard/internal/imageproxy"
	"github.com/alrayyes/forge-dashboard/internal/oauth"
)

// A board with no owner is set up through a forge by one browser at a time. It
// takes a hold, and the hold's cookie then stands where a session would on the
// few routes setup needs, and nowhere else.

// An address starts SetupHoldTries holds, then one more every SetupHoldWait.
const (
	SetupHoldTries = 4
	SetupHoldWait  = 2 * time.Hour
)

// codeSetupHeld is the components.schemas.Error code for another browser's hold.
const codeSetupHeld = "setup_held"

// setupHoldRequest matches components.schemas.SetupHoldRequest.
type setupHoldRequest struct {
	Forge string `json:"forge"`
}

// setupHoldResponse matches components.schemas.SetupHold.
type setupHoldResponse struct {
	Forge     string    `json:"forge"`
	ExpiresAt time.Time `json:"expiresAt"`
}

// writeSetupHeld answers a request another browser's hold stands in the way of.
func writeSetupHeld(w http.ResponseWriter, until time.Time) {
	body := map[string]any{"error": "setup is open in another browser", "code": codeSetupHeld}
	if !until.IsZero() {
		body["heldUntil"] = until
	}
	writeJSON(w, http.StatusConflict, body)
}

// handleSetupHoldStart answers POST /api/v1/auth/setup-hold, which anyone may
// call while the board has no owner.
func handleSetupHoldStart(deps Deps) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Cache-Control", "no-store")

		req, ok := readSetupHoldRequest(w, r, deps)
		if !ok {
			return
		}
		owned, err := deps.AuthService.HasOwner(r.Context())
		if err != nil {
			serverError(w, r, err, "could not hold setup")

			return
		}
		if owned {
			writeJSON(w, http.StatusForbidden, errorBody("this board already has an owner"))

			return
		}
		keepOrStartHold(w, r, deps, req.Forge)
	}
}

// readSetupHoldRequest reads the request, or answers it and returns false.
func readSetupHoldRequest(w http.ResponseWriter, r *http.Request, deps Deps) (setupHoldRequest, bool) {
	var req setupHoldRequest
	// Only a script on this origin can send this type, so a form elsewhere
	// can't take the hold.
	if kind, _, err := mime.ParseMediaType(r.Header.Get("Content-Type")); err != nil || kind != "application/json" {
		writeJSON(w, http.StatusUnsupportedMediaType, errorBody("send the request as application/json"))

		return req, false
	}
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		writeJSON(w, http.StatusBadRequest, errorBody("request body must be JSON with a forge"))

		return req, false
	}
	var usable bool
	switch req.Forge {
	case forgejoForge:
		usable = deps.ForgejoOAuth != nil
	case githubForge:
		usable = deps.GitHubOAuth != nil
	default:
		writeJSON(w, http.StatusBadRequest, fieldErrorBody("forge", `forge must be "forgejo" or "github"`))

		return req, false
	}
	if !usable || !deps.SettingsStore.CanSealSecrets() {
		writeJSON(w, http.StatusBadRequest, errorBody("this server cannot set up with an account on that forge"))

		return req, false
	}

	return req, true
}

// keepOrStartHold answers for a board with no owner: the caller's own hold
// again, a refusal while another's runs, or a new one.
func keepOrStartHold(w http.ResponseWriter, r *http.Request, deps Deps, forge string) {
	current, active, err := deps.AuthStore.ActiveSetupHold(r.Context(), time.Now())
	if err != nil {
		serverError(w, r, err, "could not hold setup")

		return
	}
	_, mine, err := deps.AuthStore.HoldsSetup(r.Context(), auth.HoldSecret(r), time.Now())
	if err != nil {
		serverError(w, r, err, "could not hold setup")

		return
	}
	switch {
	case mine:
		auth.SetHoldCookie(w, auth.HoldSecret(r), auth.IsHTTPS(r))
		writeJSON(w, http.StatusOK, setupHoldResponse{Forge: current.Forge, ExpiresAt: current.ExpiresAt})
	case active:
		writeSetupHeld(w, current.ExpiresAt)
	default:
		// Only a new hold counts: it is what could keep the owner out.
		limitClient(deps.SetupHoldLimiter, deps.TrustedProxies, startSetupHold(deps, forge), func(w http.ResponseWriter, _ *http.Request, seconds int) {
			w.Header().Set("Retry-After", strconv.Itoa(seconds))
			writeJSON(w, http.StatusTooManyRequests, errorBody("too many tries, try again in "+secondsText(seconds)))
		}).ServeHTTP(w, r)
	}
}

func startSetupHold(deps Deps, forge string) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		secret, hold, err := deps.AuthStore.StartSetupHold(r.Context(), auth.HoldSecret(r), auth.SetupPass(r), forge, time.Now())
		switch {
		case writeSetupRequired(w, err):
		case errors.Is(err, auth.ErrSetupHeld):
			writeSetupHeld(w, hold.ExpiresAt)
		case errors.Is(err, auth.ErrRegistrationClosed):
			writeJSON(w, http.StatusForbidden, errorBody("this board already has an owner"))
		case err != nil:
			serverError(w, r, err, "could not hold setup")
		default:
			auth.SetHoldCookie(w, secret, auth.IsHTTPS(r))
			writeJSON(w, http.StatusOK, setupHoldResponse{Forge: hold.Forge, ExpiresAt: hold.ExpiresAt})
		}
	}
}

// handleSetupHoldEnd answers DELETE /api/v1/auth/setup-hold. It ends only the
// caller's own hold.
func handleSetupHoldEnd(deps Deps) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		if secret := auth.HoldSecret(r); secret != "" {
			if err := deps.AuthStore.ReleaseSetupHold(r.Context(), secret); err != nil {
				serverError(w, r, err, "could not end the hold")

				return
			}
			deps.heldApp.drop(secret)
			auth.ClearHoldCookie(w, auth.IsHTTPS(r))
		}
		w.WriteHeader(http.StatusNoContent)
	}
}

// heldHandler serves a route for the browser that holds setup.
type heldHandler func(w http.ResponseWriter, r *http.Request, secret string, hold auth.SetupHold)

// orHeld serves held to the browser that holds setup, and otherwise to everyone
// else. A request with an API token is never the holder's.
func orHeld(deps Deps, held heldHandler, otherwise http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		secret := auth.HoldSecret(r)
		if _, bearer := auth.BearerToken(r); bearer {
			secret = ""
		}
		hold, ok, err := deps.AuthStore.HoldsSetup(r.Context(), secret, time.Now())
		switch {
		case err != nil:
			serverError(w, r, err, "could not read the setup hold")
		case ok:
			held(w, r, secret, hold)
		default:
			otherwise.ServeHTTP(w, r)
		}
	})
}

// whileUnowned keeps the calls made on ctx to public addresses: the address
// they go to is a visitor's.
func whileUnowned(ctx context.Context, deps Deps) context.Context {
	allow := deps.SetupDialAllow
	if allow == nil {
		allow = imageproxy.PublicAddress
	}

	return oauth.WithAddressRule(ctx, allow)
}

// heldInstanceCheck is POST /api/v1/setup/forgejo-instance for the holder.
func heldInstanceCheck(deps Deps) heldHandler {
	check := limitAuthAttempts(deps, handleSetupVerifyInstance())

	return func(w http.ResponseWriter, r *http.Request, _ string, _ auth.SetupHold) {
		check.ServeHTTP(w, r.WithContext(whileUnowned(r.Context(), deps)))
	}
}

// heldForgejoStart is POST /api/v1/connections/forgejo for the holder.
func heldForgejoStart(deps Deps) heldHandler {
	return func(w http.ResponseWriter, r *http.Request, secret string, _ auth.SetupHold) {
		limitAuthAttempts(deps, http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			w.Header().Set("Cache-Control", "no-store")

			start, ok := readForgejoStart(w, r, deps)
			if !ok {
				return
			}

			authorizeURL, state, err := deps.ForgejoOAuth.BeginHeld(r.Context(), start.instance, start.clientID, oauth.ReturnSetup)
			if err != nil {
				serverError(w, r, err, "could not start the sign-in")

				return
			}

			err = deps.AuthStore.RememberSetupAttempt(r.Context(), secret, state, strings.TrimSuffix(start.instance, "/"), start.clientID)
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

// heldSetupView is GET /api/v1/setup for the holder: what the Forgejo step
// needs, and nothing about an account that was linked before a reset.
func heldSetupView(deps Deps) heldHandler {
	return func(w http.ResponseWriter, r *http.Request, secret string, hold auth.SetupHold) {
		w.Header().Set("Cache-Control", "no-store")

		fj := SetupForgejo{
			RedirectURI: deps.PublicOrigin + "/api/v1/connections/forgejo/callback",
			InstanceURL: hold.InstanceURL,
			ClientID:    hold.ClientID,
			Reachable:   true,
		}
		creds, err := loadSettings(r.Context(), deps.SettingsStore)
		if err != nil {
			serverError(w, r, err, "could not read the setup state")

			return
		}
		saved, err := deps.SettingsStore.OAuthClientID(r.Context(), forgejoForge)
		if err != nil {
			serverError(w, r, err, "could not read the setup state")

			return
		}
		fj.Registered = saved != ""
		if fj.InstanceURL == "" {
			fj.InstanceURL, fj.ClientID = publicForgejoURL(creds.ForgejoURL), saved
		}

		if fj.Scopes, err = deps.ForgejoOAuth.ScopesFor(r.Context(), fj.InstanceURL, fj.ClientID); err != nil {
			serverError(w, r, err, "could not read the setup state")

			return
		}

		_, entered := deps.heldApp.get(secret)

		writeJSON(w, http.StatusOK, SetupResponse{
			GitHub: SetupGitHub{
				Configured:    hold.Forge == githubForge && (entered || deps.GitHubOAuth.Configured()),
				Installations: []SetupInstallation{},
			},
			Forgejo: fj,
			Holding: true,
		})
	}
}

// heldForgejoCallback finishes the holder's sign-in, which makes that account
// the board's owner. A callback for anything else is next's.
func heldForgejoCallback(deps Deps, next http.Handler) http.Handler {
	return orHeld(deps, func(w http.ResponseWriter, r *http.Request, secret string, hold auth.SetupHold) {
		if deps.ForgejoOAuth == nil || !hold.IsAttempt(r.URL.Query().Get("state")) {
			next.ServeHTTP(w, r)

			return
		}

		deps.authStep(stepConnect, fixedProvider(forgejoForge), recordSuccess,
			handleHeldForgejoCallback(deps, secret)).ServeHTTP(w, r)
	}, next)
}

func handleHeldForgejoCallback(deps Deps, secret string) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		loginCallbackHeaders(w)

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
		case code == "":
			redirectSignInError(w, r, deps.ForgejoOAuth.Abandon(state), forgejoForge, setupErrInvalidState)

			return
		}

		_, _, err := deps.ForgejoOAuth.FinishHeld(whileUnowned(r.Context(), deps), state, code, func(ctx context.Context, link oauth.Link) error {
			return claimBoard(ctx, deps, secret, link)
		})
		if err != nil {
			slog.Warn("setup: the Forgejo sign-in did not finish", "error", errorChain(err))
			redirectSignInError(w, r, oauth.ReturnSetup, forgejoForge, setupErrorFor(forgejoForge, err))

			return
		}

		ctx := context.WithoutCancel(r.Context())
		if !signInClaimedOwner(ctx, w, r, deps, forgejoForge) {
			return
		}
		_ = rebuildSources(ctx, deps)
		redirectSignedIn(w, r, oauth.ReturnSetup)
	}
}

// signInClaimedOwner retires the hold of a board that was just claimed and
// signs its new owner in. ctx must outlive the request: the board is owned, so
// what follows must not depend on the browser staying. It reports whether the
// caller may go on.
func signInClaimedOwner(ctx context.Context, w http.ResponseWriter, r *http.Request, deps Deps, forge string) bool {
	if err := deps.AuthStore.FinishForgeClaim(ctx); err != nil {
		slog.Warn("setup: the hold outlived the claim", "error", errorChain(err))
	}
	deps.heldApp.dropAll()
	auth.ClearHoldCookie(w, auth.IsHTTPS(r))
	if auth.SetupPass(r) != "" {
		auth.ClearSetupCookie(w, auth.IsHTTPS(r))
	}
	token, err := deps.AuthService.CreateForgeSession(ctx, forge)
	if err != nil {
		serverError(w, r, err, "could not start session")

		return false
	}
	auth.SetSessionCookie(w, token, auth.IsHTTPS(r))

	return true
}

// claimBoard makes the holder's account the owner, with its link saved and
// sign-in with Forgejo on. On an error the board has no owner.
func claimBoard(ctx context.Context, deps Deps, secret string, link oauth.Link) error {
	userID, err := deps.AuthService.ClaimByForge(ctx, secret)
	if err != nil {
		return fmt.Errorf("api: claim the board: %w", err)
	}
	err = saveForgejoLink(ctx, deps.SettingsStore, link)
	if err == nil {
		if err = deps.SettingsStore.SetSignIn(ctx, forgejoForge, true); err != nil {
			err = errors.Join(err, deps.SettingsStore.DeleteOAuthToken(context.WithoutCancel(ctx), forgejoForge))
		}
	}
	if err != nil {
		return fmt.Errorf("api: claim the board: %w",
			errors.Join(err, deps.AuthStore.UndoForgeClaim(context.WithoutCancel(ctx), userID)))
	}
	setAuthActor(ctx, "owner")

	return nil
}

// heldStatus fills in what registration-status says about a hold.
func heldStatus(r *http.Request, store *auth.Store, resp *registrationStatusResponse) error {
	hold, active, err := store.ActiveSetupHold(r.Context(), time.Now())
	if err != nil {
		return fmt.Errorf("api: read the setup hold: %w", err)
	}
	if !active {
		return nil
	}
	_, mine, err := store.HoldsSetup(r.Context(), auth.HoldSecret(r), time.Now())
	if err != nil {
		return fmt.Errorf("api: read the setup hold: %w", err)
	}
	if mine {
		resp.Holding = hold.Forge

		return nil
	}
	resp.HeldUntil = &hold.ExpiresAt

	return nil
}
