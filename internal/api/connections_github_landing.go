package api

import (
	"net/http"
	"net/url"

	"github.com/alrayyes/forge-dashboard/internal/oauth"
)

// installRequested is the value of the `install` query that says an owner asked
// the organisation's owners to approve the App.
const installRequested = "requested"

// setupState is the state the setup page's own install link carries. GitHub
// hands it back to the Setup URL.
const setupState = "setup"

// installLanding is where GitHub's return to the Setup URL ends. GitHub sends
// the browser to that one address from wherever the install started. The setup
// page opens once, so only an install that started there goes back to it. Any
// other lands on Settings (#8485).
type installLanding struct {
	settings bool
}

// landingAfterInstall reads the state the install was started with. It only
// picks between two fixed pages, so a made-up value can't send anyone anywhere
// else.
func landingAfterInstall(r *http.Request) installLanding {
	return installLanding{settings: installReturn(r) == oauth.ReturnSettings}
}

// installReturn is where an install started.
func installReturn(r *http.Request) oauth.ReturnTo {
	if r.URL.Query().Get("state") == setupState {
		return oauth.ReturnSetup
	}

	return oauth.ReturnSettings
}

// done is the return after an installation was saved.
func (l installLanding) done(w http.ResponseWriter, r *http.Request) {
	l.redirect(w, r, url.Values{})
}

// requested is the return of an owner who asked the organisation's owners.
func (l installLanding) requested(w http.ResponseWriter, r *http.Request) {
	setAuthOutcome(r.Context(), authRequested)
	l.redirect(w, r, url.Values{"install": {installRequested}})
}

// fail is the return when nothing was saved. The code is one of the fixed
// setup error codes, and Settings is also told which forge it is about.
func (l installLanding) fail(w http.ResponseWriter, r *http.Request, code string) {
	if !l.settings {
		redirectSetupError(w, r, code)

		return
	}

	setAuthOutcome(r.Context(), code)
	redirectSettings(w, r, url.Values{"error": {code}, "forge": {"github"}})
}

func (l installLanding) redirect(w http.ResponseWriter, r *http.Request, query url.Values) {
	if l.settings {
		redirectSettings(w, r, query)

		return
	}

	target := setupPath
	if len(query) > 0 {
		target += "?" + query.Encode()
	}

	http.Redirect(w, r, target, http.StatusSeeOther)
}
