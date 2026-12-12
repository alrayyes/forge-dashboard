package api

import (
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"log/slog"
	"net/http"
	"strings"
	"unicode"

	"github.com/alrayyes/forge-dashboard/internal/oauth"
	"github.com/alrayyes/forge-dashboard/internal/ratelimit"
)

// loginCookieName holds the secret of the browser that began a forge sign-in.
// The __Host- prefix makes a browser refuse it unless it is Secure, has Path=/
// and names no Domain, so a sibling subdomain can't set it.
const loginCookieName = "__Host-fd_login"

// maxNextLength bounds the page a login returns to.
const maxNextLength = 2048

// authOAuthBeginRequest matches components.schemas.AuthOAuthBeginRequest.
type authOAuthBeginRequest struct {
	Next string `json:"next"`
}

// authOAuthBeginResponse matches components.schemas.AuthOAuthBeginResponse.
type authOAuthBeginResponse struct {
	URL string `json:"url"`
}

// handleAuthOAuthBegin answers POST /api/v1/auth/oauth/{forge}/begin: it
// starts a sign-in with the account the owner linked and allowed, and returns
// the forge's consent page. It needs no session, so it is the part of the
// sign-in anyone can reach, and it reveals nothing about which forges exist
// beyond what GET /api/v1/auth/methods already lists.
func handleAuthOAuthBegin(deps Deps) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Cache-Control", "no-store")

		forge := r.PathValue("forge")

		next, ok := readLoginNext(w, r)
		if !ok {
			return
		}

		instance, ok := offeredToVisitor(r, deps, forge)
		if !ok {
			writeJSON(w, http.StatusNotFound, errorBody("not_available"))

			return
		}

		authorizeURL, browser, err := beginLogin(r, deps, forge, instance, next)

		switch {
		case errors.Is(err, oauth.ErrTooManyPending):
			w.Header().Set("Retry-After", "60")
			writeJSON(w, http.StatusTooManyRequests, errorBody("rate_limited"))
		case errors.Is(err, oauth.ErrNotConfigured):
			writeJSON(w, http.StatusNotFound, errorBody("not_available"))
		case err != nil:
			slog.Error("beginning a forge sign-in failed", "forge", forge, "err", err)
			writeJSON(w, http.StatusInternalServerError, errorBody("internal"))
		default:
			setLoginCookie(w, browser)
			writeJSON(w, http.StatusOK, authOAuthBeginResponse{URL: authorizeURL})
		}
	}
}

// offeredToVisitor is whether forge may be offered to someone with no session:
// there is an owner, and the forge is linked and opted in.
func offeredToVisitor(r *http.Request, deps Deps, forge string) (string, bool) {
	registered, err := deps.AuthService.HasAnyRegisteredUser(r.Context())
	if err != nil {
		slog.Warn("forge sign-in: reading whether an owner exists failed", "err", err)

		return "", false
	}

	if !registered {
		return "", false
	}

	return signInLink(r.Context(), deps, forge)
}

func beginLogin(r *http.Request, deps Deps, forge, instance, next string) (string, string, error) {
	// The same key the rate limit counts by. Visitors a trusted proxy names no
	// client for share the proxy's.
	client, _ := ratelimit.ClientAddr(r, deps.TrustedProxies)

	switch forge {
	case "github":
		if deps.GitHubOAuth == nil {
			return "", "", oauth.ErrNotConfigured
		}

		u, browser, err := deps.GitHubOAuth.BeginLogin(client, next)

		return u, browser, wrapLogin(err)
	case "forgejo":
		u, browser, err := deps.ForgejoOAuth.BeginLogin(r.Context(), instance, client, next)

		return u, browser, wrapLogin(err)
	default:
		return "", "", oauth.ErrNotConfigured
	}
}

func wrapLogin(err error) error {
	if err == nil {
		return nil
	}

	return fmt.Errorf("begin login: %w", err)
}

// readLoginNext reads the optional body. A page that isn't one of this site's
// own paths is refused rather than quietly dropped, so a caller finds the
// mistake. It writes the 400 itself.
func readLoginNext(w http.ResponseWriter, r *http.Request) (string, bool) {
	var req authOAuthBeginRequest

	err := json.NewDecoder(io.LimitReader(r.Body, 4096)).Decode(&req)
	if err != nil && !errors.Is(err, io.EOF) {
		writeJSON(w, http.StatusBadRequest, errorBody("invalid_request"))

		return "", false
	}

	if req.Next == "" {
		return "", true
	}

	if !isLocalPath(req.Next) {
		writeJSON(w, http.StatusBadRequest, errorBody("invalid_next"))

		return "", false
	}

	return req.Next, true
}

// isLocalPath says whether p is a path on this site: one slash first, never two
// (a protocol-relative URL) or a backslash (some browsers read it as a slash),
// and no control character.
func isLocalPath(p string) bool {
	if len(p) > maxNextLength || !strings.HasPrefix(p, "/") || strings.HasPrefix(p, "//") || strings.ContainsRune(p, '\\') {
		return false
	}

	for _, c := range p {
		if unicode.IsControl(c) {
			return false
		}
	}

	return true
}

func setLoginCookie(w http.ResponseWriter, browser string) {
	// Secure is always set: __Host- requires it, and browsers treat localhost as
	// a secure context. SameSite=Lax still sends it on the forge's top-level
	// redirect back to the callback.
	http.SetCookie(w, &http.Cookie{
		Name:     loginCookieName,
		Value:    browser,
		Path:     "/",
		MaxAge:   int(oauth.AttemptTTL.Seconds()),
		HttpOnly: true,
		Secure:   true,
		SameSite: http.SameSiteLaxMode,
	})
}
