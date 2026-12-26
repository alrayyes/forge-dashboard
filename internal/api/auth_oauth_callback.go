package api

import (
	"context"
	"errors"
	"log/slog"
	"net/http"
	"net/url"
	"strings"

	"github.com/alrayyes/forge-dashboard/internal/auth"
	"github.com/alrayyes/forge-dashboard/internal/oauth"
)

// Codes a failed sign-in to the dashboard hands the login page, in ?error=.
const (
	loginErrAccessDenied = "access_denied"
	loginErrInvalidState = "invalid_state"
	loginErrNotLinked    = "not_linked"
	loginErrNotAvailable = "not_available"
	loginErrNoAccount    = "no_account"
	loginErrExchange     = "exchange_failed"
	loginErrUnreadable   = "account_unreadable"
	loginErrUnreachable  = "forge_unreachable"
	loginErrInternal     = "internal"
	loginErrRateLimited  = "rate_limited"
	loginErrGrantExists  = setupErrGrantExists

	loginPage = "/login.html"
)

// loginAttempt is the part of a forge's OAuth client a sign-in to the dashboard
// uses. GitHub and Forgejo both have it.
type loginAttempt interface {
	IsLogin(state string) bool
	CheckIssuer(state, iss string) bool
	Abandon(state string) oauth.ReturnTo
	FinishLogin(ctx context.Context, state, browser, code string) (oauth.LoginIdentity, error)
}

// loginClient is forge's client, or nil when the server has none.
func loginClient(deps Deps, forge string) loginAttempt {
	switch {
	case forge == githubForge && deps.GitHubOAuth != nil:
		return deps.GitHubOAuth
	case forge == forgejoForge && deps.ForgejoOAuth != nil:
		return deps.ForgejoOAuth
	default:
		return nil
	}
}

// loginOrConnect routes a forge's callback. A state that began a sign-in to the
// dashboard is finished here, before any session check: the browser has none
// yet, so it counts against the sign-in rate limit. Anything else is a
// connection, and is connect's to answer, unchanged and uncounted.
func loginOrConnect(deps Deps, forge string, connect http.Handler) http.Handler {
	login := deps.authStep(stepForgeSignIn, fixedProvider(forge), recordSuccess,
		limitAttempts(deps, handleAuthOAuthCallback(deps, forge), refuseLoginCallback(deps, forge)))

	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if client := loginClient(deps, forge); client != nil && client.IsLogin(r.URL.Query().Get("state")) {
			login.ServeHTTP(w, r)

			return
		}

		connect.ServeHTTP(w, r)
	})
}

// refuseLoginCallback answers a sign-in's callback that is over the rate limit.
// The browser is in a tab, so it goes to the login page, not to a JSON 429. The
// attempt is dropped: the redirect leaves no code or state to retry with.
func refuseLoginCallback(deps Deps, forge string) func(http.ResponseWriter, *http.Request, int) {
	return func(w http.ResponseWriter, r *http.Request, _ int) {
		loginCallbackHeaders(w)
		loginClient(deps, forge).Abandon(r.URL.Query().Get("state"))
		redirectLoginError(w, r, forge, loginErrRateLimited)
	}
}

// loginCallbackHeaders: the query holds a one-time code, and the answer may
// hold a session, so nothing keeps either, and the next page isn't told where
// the browser came from.
func loginCallbackHeaders(w http.ResponseWriter) {
	w.Header().Set("Cache-Control", "no-store")
	w.Header().Set("Referrer-Policy", "no-referrer")
}

// handleAuthOAuthCallback finishes a sign-in to the dashboard. Whatever goes
// wrong, the browser is sent to the login page with a fixed code: the forge's
// own error, the code and the state are never echoed or logged.
func handleAuthOAuthCallback(deps Deps, forge string) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		loginCallbackHeaders(w)

		client := loginClient(deps, forge)
		q := r.URL.Query()
		state, code := q.Get("state"), q.Get("code")
		setAuthIssuer(r.Context(), q.Get("iss"))

		switch {
		// Only for a live attempt: a made-up callback must not change anything.
		case refusedForGrant(forge, q) && client.IsLogin(state):
			deps.ForgejoOAuth.Refused(r.Context(), state, loginBrowser(r))
			redirectLoginError(w, r, forge, loginErrGrantExists)

			return
		case q.Get("error") != "":
			client.Abandon(state)
			redirectLoginError(w, r, forge, loginErrAccessDenied)

			return
		case code == "":
			client.Abandon(state)
			redirectLoginError(w, r, forge, loginErrInvalidState)

			return
		case !client.CheckIssuer(state, q.Get("iss")):
			// RFC 9207: a callback that names its issuer must name the one the
			// attempt began with. Checked before the code is exchanged, so a
			// response replayed from another server never reaches a token endpoint.
			client.Abandon(state)
			redirectLoginError(w, r, forge, loginErrNotLinked)

			return
		}

		who, err := client.FinishLogin(r.Context(), state, loginBrowser(r), code)
		if err != nil {
			redirectLoginError(w, r, forge, loginErrorFor(forge, err))

			return
		}

		if failure := checkLoginAccount(r.Context(), deps, forge, who); failure != "" {
			redirectLoginError(w, r, forge, failure)

			return
		}

		token, err := deps.AuthService.CreateForgeSession(r.Context(), forge)
		if err != nil {
			slog.Error("forge sign-in: could not start a session", "forge", forge, "err", err)
			redirectLoginError(w, r, forge, loginErrInternal)

			return
		}

		setAuthActorOwner(r.Context(), deps.AuthStore)
		auth.SetSessionCookie(w, token, auth.IsHTTPS(r))
		clearLoginCookie(w)
		warmUpAggregator(r.Context(), deps)

		redirectSignedInLogin(w, r, deps, forge, who.Next)
	}
}

// redirectSignedInLogin sends the browser on once the session has started. A
// link the forge rejected stays dead until the owner signs in again from the
// Account page, so the browser goes there to be told, not to next.
func redirectSignedInLogin(w http.ResponseWriter, r *http.Request, deps Deps, forge, next string) {
	if stale, err := deps.SettingsStore.OAuthNeedsSignIn(r.Context(), forge); err == nil && stale {
		setAuthOutcome(r.Context(), setupErrNeedsReconnect)
		redirectAccount(w, r, url.Values{"error": {setupErrNeedsReconnect}, "forge": {forge}})

		return
	}

	if next == "" {
		next = "/"
	}

	http.Redirect(w, r, next, http.StatusSeeOther)
}

// loginBrowser is the secret the browser kept when the sign-in began, "" when it
// sent none.
func loginBrowser(r *http.Request) string {
	if ck, err := r.Cookie(loginCookieName); err == nil {
		return ck.Value
	}

	return ""
}

// checkLoginAccount is "" when who is the account the owner linked and allowed to
// sign in, else the code that says why not. The match is on forge, instance and
// the account's immutable id, never its name, which can be renamed or reused.
func checkLoginAccount(ctx context.Context, deps Deps, forge string, who oauth.LoginIdentity) string {
	owned, err := deps.AuthService.HasOwner(ctx)
	if err != nil {
		slog.Warn("forge sign-in: reading whether an owner exists failed", "err", err)

		return loginErrInternal
	}

	if !owned {
		return loginErrNoAccount
	}

	instance, id, ok := signInAccount(ctx, deps, forge)
	if !ok {
		return loginErrNotAvailable
	}

	if id == 0 || id != who.AccountID {
		return loginErrNotLinked
	}

	// GitHub has one host, set by the server. A Forgejo account is only the same
	// one on the instance it was linked on.
	if forge == forgejoForge && strings.TrimSuffix(instance, "/") != strings.TrimSuffix(who.Instance, "/") {
		return loginErrNotLinked
	}

	return ""
}

// loginErrorFor names why a sign-in's code could not be turned into an account.
func loginErrorFor(forge string, err error) string {
	switch {
	case errors.Is(err, oauth.ErrInvalidState):
		return loginErrInvalidState
	// Before the two below, which it is wrapped beside.
	case errors.Is(err, oauth.ErrUnreachable):
		slog.Warn(forge + " sign-in: the forge didn't answer")

		return loginErrUnreachable
	case errors.Is(err, oauth.ErrExchange):
		slog.Warn(forge + " sign-in: code exchange refused")

		return loginErrExchange
	case errors.Is(err, oauth.ErrAccount):
		slog.Warn(forge + " sign-in: could not read the account")

		return loginErrUnreadable
	default:
		slog.Warn(forge + " sign-in: failed")

		return loginErrInternal
	}
}

func redirectLoginError(w http.ResponseWriter, r *http.Request, forge, code string) {
	setAuthOutcome(r.Context(), code)
	clearLoginCookie(w)
	http.Redirect(w, r, loginPage+"?"+url.Values{"error": {code}, "forge": {forge}}.Encode(), http.StatusSeeOther)
}

// clearLoginCookie ends the browser cookie: its attempt is over either way.
func clearLoginCookie(w http.ResponseWriter) {
	http.SetCookie(w, &http.Cookie{
		Name:     loginCookieName,
		Value:    "",
		Path:     "/",
		MaxAge:   -1,
		HttpOnly: true,
		Secure:   true,
		SameSite: http.SameSiteLaxMode,
	})
}
