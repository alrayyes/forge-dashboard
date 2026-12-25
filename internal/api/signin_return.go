package api

import (
	"net/http"
	"net/url"

	"github.com/alrayyes/forge-dashboard/internal/oauth"
)

// settingsPath and settingsSection are where a sign-in started on the Settings
// page lands, and accountPath is where one started on the Account page does.
const (
	settingsPath    = "/settings.html"
	settingsSection = "connections"
	accountPath     = "/account.html"
)

const returnToProblem = `returnTo must be "setup", "settings" or "account"`

// returnTarget reads the returnTo of a start request. Left out, it is the setup
// page. Anything but a listed name is refused, so no address a caller sends can
// ever be redirected to.
func returnTarget(asked *string) (oauth.ReturnTo, bool) {
	if asked == nil {
		return oauth.ReturnSetup, true
	}

	switch to := oauth.ReturnTo(*asked); to {
	case oauth.ReturnSetup, oauth.ReturnSettings, oauth.ReturnAccount:
		return to, true
	default:
		return "", false
	}
}

// returnPage is the address of the page to names.
func returnPage(to oauth.ReturnTo) string {
	switch to {
	case oauth.ReturnSettings:
		return settingsPath + "#" + settingsSection
	case oauth.ReturnAccount:
		return accountPath
	case oauth.ReturnSetup:
		return setupPath
	default:
		return setupPath
	}
}

// redirectSignedIn sends the browser back after a finished sign-in.
func redirectSignedIn(w http.ResponseWriter, r *http.Request, to oauth.ReturnTo) {
	http.Redirect(w, r, returnPage(to), http.StatusSeeOther)
}

// redirectSignInError sends the browser back after a sign-in that did not
// finish. Settings and Account both hold both forges, so they are also told
// which one failed.
func redirectSignInError(w http.ResponseWriter, r *http.Request, to oauth.ReturnTo, forge, code string) {
	if to != oauth.ReturnSettings && to != oauth.ReturnAccount {
		redirectSetupError(w, r, code)

		return
	}

	setAuthOutcome(r.Context(), code)

	query := url.Values{"error": {code}, "forge": {forge}}
	if to == oauth.ReturnAccount {
		redirectAccount(w, r, query)

		return
	}

	redirectSettings(w, r, query)
}

// redirectAccount sends the browser to the Account page, with what it is to say
// there in the query.
func redirectAccount(w http.ResponseWriter, r *http.Request, query url.Values) {
	http.Redirect(w, r, accountPath+"?"+query.Encode(), http.StatusSeeOther)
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
