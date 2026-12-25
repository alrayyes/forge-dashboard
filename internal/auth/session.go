package auth

import (
	"net/http"
	"strings"
	"time"
)

// CookieName is the session cookie forge-dashboard sets and reads. Its
// value is an opaque token — Store.UserForSession is what resolves it to
// a user, never anything decoded client-side.
const CookieName = "forge_dashboard_session"

// SessionKind is how a session began. A session that began with a forge
// account can use the dashboard but not change how the owner signs in.
type SessionKind string

const (
	// SessionPasskey began with a passkey ceremony.
	SessionPasskey SessionKind = "passkey"
	// SessionForge began with a sign-in through a connected forge account.
	SessionForge SessionKind = "forge"
)

// SetSessionCookie sets token as the session cookie on w. secure mirrors
// whether the request itself arrived over HTTPS — see isHTTPS, called by
// the handler that has the *http.Request this cookie is a response to.
func SetSessionCookie(w http.ResponseWriter, token string, secure bool) {
	// HttpOnly, Secure and SameSite are all set below; gosec's G124 can't
	// tell that from a struct literal whose Secure field is a parameter
	// rather than a literal `true`, so it flags this as if none were set.
	// #nosec G124 -- secure comes from IsHTTPS, not omitted.
	http.SetCookie(w, &http.Cookie{
		Name:     CookieName,
		Value:    token,
		Path:     "/",
		HttpOnly: true,
		Secure:   secure,
		SameSite: http.SameSiteLaxMode,
		Expires:  time.Now().Add(SessionTTL),
	})
}

// ClearSessionCookie expires the session cookie immediately — logout.
func ClearSessionCookie(w http.ResponseWriter, secure bool) {
	// #nosec G124 -- see SetSessionCookie.
	http.SetCookie(w, &http.Cookie{
		Name:     CookieName,
		Value:    "",
		Path:     "/",
		HttpOnly: true,
		Secure:   secure,
		SameSite: http.SameSiteLaxMode,
		MaxAge:   -1,
	})
}

// SessionToken reads the session cookie from r, if any.
func SessionToken(r *http.Request) (string, bool) {
	c, err := r.Cookie(CookieName)
	if err != nil || c.Value == "" {
		return "", false
	}

	return c.Value, true
}

// SetupCookieName carries the pass of the browser that entered a reset board's
// setup code. It is sent to the sign-in endpoints only.
const SetupCookieName = "forge_dashboard_setup"

const setupCookiePath = "/api/v1/auth"

// SetSetupCookie keeps the pass AcceptSetupCode returned in the browser.
func SetSetupCookie(w http.ResponseWriter, pass string, secure bool) {
	// #nosec G124 -- see SetSessionCookie.
	http.SetCookie(w, &http.Cookie{
		Name:     SetupCookieName,
		Value:    pass,
		Path:     setupCookiePath,
		HttpOnly: true,
		Secure:   secure,
		SameSite: http.SameSiteStrictMode,
		MaxAge:   int(SetupPassTTL.Seconds()),
	})
}

// ClearSetupCookie drops the pass once setup is done.
func ClearSetupCookie(w http.ResponseWriter, secure bool) {
	// #nosec G124 -- see SetSessionCookie.
	http.SetCookie(w, &http.Cookie{
		Name:     SetupCookieName,
		Path:     setupCookiePath,
		HttpOnly: true,
		Secure:   secure,
		SameSite: http.SameSiteStrictMode,
		MaxAge:   -1,
	})
}

// SetupPass reads the setup cookie from r, "" without one.
func SetupPass(r *http.Request) string {
	c, err := r.Cookie(SetupCookieName)
	if err != nil {
		return ""
	}

	return c.Value
}

// BearerToken reads an "Authorization: Bearer <token>" header from r, if
// any — a personal API token, checked by RequireAuth as a fallback when
// there's no session cookie, so a script can authenticate the same way a
// signed-in browser does with no WebAuthn ceremony to perform.
func BearerToken(r *http.Request) (string, bool) {
	value, ok := strings.CutPrefix(r.Header.Get("Authorization"), "Bearer ")
	if !ok || value == "" {
		return "", false
	}

	return value, true
}

// IsHTTPS reports whether r itself arrived over TLS, directly or via a
// reverse proxy that sets the standard forwarded-proto header (Traefik,
// in front of this service's own deployment, terminates TLS and always
// sets it) — the deciding factor for whether the session cookie can carry
// Secure without locking out a plain-HTTP local dev run.
func IsHTTPS(r *http.Request) bool {
	if r.TLS != nil {
		return true
	}

	return r.Header.Get("X-Forwarded-Proto") == "https"
}
