package api

import (
	"net/http"
	"net/url"

	"github.com/alrayyes/forge-dashboard/internal/oauth"
)

// settingsPath and settingsSection are where a sign-in started on the Settings
// page lands.
const (
	settingsPath    = "/settings.html"
	settingsSection = "connections"
)

const returnToProblem = `returnTo must be "setup" or "settings"`

// returnTarget reads the returnTo of a start request. Left out, it is the setup
// page. Anything but a listed name is refused, so no address a caller sends can
// ever be redirected to.
func returnTarget(asked *string) (oauth.ReturnTo, bool) {
	if asked == nil {
		return oauth.ReturnSetup, true
	}

	switch to := oauth.ReturnTo(*asked); to {
	case oauth.ReturnSetup, oauth.ReturnSettings:
		return to, true
	default:
		return "", false
	}
}

// redirectSignedIn sends the browser back after a finished sign-in.
func redirectSignedIn(w http.ResponseWriter, r *http.Request, to oauth.ReturnTo) {
	target := setupPath
	if to == oauth.ReturnSettings {
		target = settingsPath + "#" + settingsSection
	}

	http.Redirect(w, r, target, http.StatusSeeOther)
}

// redirectSignInError sends the browser back after a sign-in that did not
// finish. Settings holds both forges, so it is also told which one failed.
func redirectSignInError(w http.ResponseWriter, r *http.Request, to oauth.ReturnTo, forge, code string) {
	if to != oauth.ReturnSettings {
		redirectSetupError(w, r, code)

		return
	}

	setAuthOutcome(r.Context(), code)
	redirectSettings(w, r, url.Values{"error": {code}, "forge": {forge}})
}

// redirectSettings sends the browser to the Settings page's connections, with
// what it is to say there in the query.
func redirectSettings(w http.ResponseWriter, r *http.Request, query url.Values) {
	target := settingsPath
	if len(query) > 0 {
		target += "?" + query.Encode()
	}

	http.Redirect(w, r, target+"#"+settingsSection, http.StatusSeeOther)
}
