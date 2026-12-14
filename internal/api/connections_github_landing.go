package api

import (
	"net/http"
	"net/url"
)

// installRequested is the value of the `install` query that says an owner asked
// the organisation's owners to approve the App.
const installRequested = "requested"

// installLanding is where GitHub's return to the Setup URL ends. GitHub sends
// the browser to that one address from wherever the install started, so the
// board decides (#7356): a board that has finished setup lands on Settings, and
// one still in first-time setup lands on the setup page.
type installLanding struct {
	settings bool
}

// landingAfterInstall reads whether the board has finished setup, before the
// installation in this request is saved, as that save would finish it. It says
// no whenever it is unsure, so a read that fails keeps the setup page, which
// still works.
func landingAfterInstall(r *http.Request, deps Deps) installLanding {
	installed, err := deps.SettingsStore.Installations(r.Context())
	if err == nil && len(installed) > 0 {
		return installLanding{settings: true}
	}

	linked, err := deps.SettingsStore.HasOAuthToken(r.Context(), forgejoForge)

	return installLanding{settings: err == nil && linked}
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
