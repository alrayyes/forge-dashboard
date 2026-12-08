package api

import (
	"errors"
	"net/http"
	"net/url"

	"github.com/alrayyes/forge-dashboard/internal/auth"
	"github.com/alrayyes/forge-dashboard/internal/oauth"
)

// orSignInAgain wraps a route a forge redirects the browser to. Where authed
// would answer a dead session with a JSON 401, which is a dead end in a browser
// tab, this goes to the sign-in page. Everyone else is authed's to answer.
//
// returnTo says where the sign-in was started from. Only that fixed name goes
// into the address: never the forge's code or state, or anything else the
// request holds (RFC 9700, section 4.2).
func orSignInAgain(store *auth.Store, returnTo func(*http.Request) oauth.ReturnTo, authed http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if !sessionEnded(store, r) {
			authed.ServeHTTP(w, r)

			return
		}

		next := setupPath
		if returnTo(r) == oauth.ReturnSettings {
			next = settingsPath + "#" + settingsSection
		}

		w.Header().Set("Cache-Control", "no-store")
		http.Redirect(w, r, "/login.html?"+url.Values{"expired": {"connect"}, "next": {next}}.Encode(), http.StatusSeeOther)
	})
}

// sessionEnded is whether r is a browser with no live session. A request with
// an API token and no cookie is not one, and neither is a failed lookup.
func sessionEnded(store *auth.Store, r *http.Request) bool {
	token, ok := auth.SessionToken(r)
	if !ok {
		_, bearer := auth.BearerToken(r)

		return !bearer
	}

	_, err := store.UserForSession(r.Context(), token)

	return errors.Is(err, auth.ErrNotFound)
}

// toSetup is the returnTo of a redirect that carries no state.
func toSetup(*http.Request) oauth.ReturnTo { return oauth.ReturnSetup }

// forgejoReturn and githubReturn read where a pending sign-in goes back to and
// leave it pending.
func forgejoReturn(deps Deps) func(*http.Request) oauth.ReturnTo {
	return func(r *http.Request) oauth.ReturnTo {
		if deps.ForgejoOAuth == nil {
			return oauth.ReturnSetup
		}

		return deps.ForgejoOAuth.ReturnFor(r.URL.Query().Get("state"))
	}
}

func githubReturn(deps Deps) func(*http.Request) oauth.ReturnTo {
	return func(r *http.Request) oauth.ReturnTo {
		if deps.GitHubOAuth == nil {
			return oauth.ReturnSetup
		}

		return deps.GitHubOAuth.ReturnFor(r.URL.Query().Get("state"))
	}
}
