package api

import (
	"net/http"
	"net/url"
	"slices"
	"strings"

	"github.com/alrayyes/forge-dashboard/internal/auth"
)

const needsYouPagePath = "/needs-you.html"

// signedInPages are the pages behind a session that sign-in may lead to: the
// same list as web/src/lib/data/sign-in.ts.
var signedInPages = []string{
	"/",
	"/pull-requests.html",
	"/releases.html",
	"/bots.html",
	"/issues.html",
	needsYouPagePath,
	"/insights.html",
	"/milestones.html",
	"/audit-log.html",
	settingsPath,
	accountPath,
	"/account",
	"/changelog.html",
	setupPath,
	"/setup.html",
}

// skipSignIn sends a browser that already has a live session past the login
// page, to where next says. Everyone else gets the page.
func skipSignIn(store *auth.Store, page http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if token, ok := auth.SessionToken(r); ok {
			if _, err := store.UserForSession(r.Context(), token); err == nil {
				w.Header().Set("Cache-Control", "no-store")
				// returnPath builds the address from a page named above.
				http.Redirect(w, r, returnPath(r.URL.Query().Get("next")), http.StatusFound) //nolint:gosec,nolintlint // cannot leave this origin

				return
			}
		}

		page.ServeHTTP(w, r)
	})
}

// returnPath is next rebuilt from a page in signedInPages, or the front page.
// Anyone can write next into a link (OWASP, Unvalidated Redirects and
// Forwards). The path has to be a page's exactly, so an encoded or dotted
// spelling of one goes to the front page too.
func returnPath(next string) string {
	u, err := url.Parse(next)
	if err != nil || u.Scheme != "" || u.Host != "" || strings.HasPrefix(next, "//") {
		return "/"
	}

	i := slices.Index(signedInPages, u.EscapedPath())
	if i < 0 {
		return "/"
	}

	to := signedInPages[i]
	if u.RawQuery != "" {
		to += "?" + strings.ReplaceAll(u.RawQuery, " ", "%20")
	}
	// The one section carried over: where a forge connect ends.
	if u.Path == settingsPath && u.Fragment == settingsSection {
		to += "#" + settingsSection
	}

	return to
}
