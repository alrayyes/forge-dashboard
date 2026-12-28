package api_test

import (
	"net/http"
	"net/url"
	"testing"

	authpkg "github.com/alrayyes/forge-dashboard/internal/auth"
	"github.com/stretchr/testify/assert"
)

func TestLoginPage_WithASession_GoesOnToNext(t *testing.T) {
	t.Parallel()

	srv := newTestServer(t)
	cookie, _, _ := registerViaRealCeremony(t, srv)

	for next, want := range map[string]string{
		"":                             "/",
		"/?q=x":                        "/?q=x",
		"/pull-requests.html?q=a&r=b":  "/pull-requests.html?q=a&r=b",
		"/releases.html":               "/releases.html",
		"/bots.html":                   "/bots.html",
		"/issues.html":                 "/issues.html",
		"/needs-you.html?notice=a":     "/needs-you.html?notice=a",
		"/insights.html":               "/insights.html",
		"/milestones.html":             "/milestones.html",
		"/settings.html":               "/settings.html",
		"/settings.html#connections":   "/settings.html#connections",
		"/settings.html#repositories":  "/settings.html",
		"/bots.html#connections":       "/bots.html",
		"/changelog.html":              "/changelog.html",
		"/account":                     "/account",
		"/account.html":                "/account.html",
		"/account.html#connections":    "/account.html",
		"/setup":                       "/setup",
		"/setup.html":                  "/setup.html",
		"/bots.html?q=a b":             "/bots.html?q=a%20b",
		"settings.html":                "/",
		"//evil.example":               "/",
		"//evil.example/settings.html": "/",
		"https://evil.example/":        "/",
		"javascript:alert(1)":          "/",
		`\\evil.example`:               "/",
		`/\evil.example`:               "/",
		"/\t/evil.example":             "/",
		"/\r\nSet-Cookie: a=b":         "/",
		"/%2F%2Fevil.example":          "/",
		"/%5Cevil.example":             "/",
		"/settings%2ehtml":             "/",
		"/a/../settings.html":          "/",
		"/login.html":                  "/",
		"/api/v1/settings":             "/",
		"/changelog.json":              "/",
	} {
		t.Run(next, func(t *testing.T) {
			t.Parallel()

			target := srv.URL + "/login.html"
			if next != "" {
				target += "?" + url.Values{"next": {next}}.Encode()
			}

			resp := comeBack(t, target, cookie) //nolint:bodyclose // closed in t.Cleanup

			assert.Equal(t, http.StatusFound, resp.StatusCode)
			assert.Equal(t, want, resp.Header.Get("Location"))
			assert.Equal(t, "no-store", resp.Header.Get("Cache-Control"))
		})
	}
}

func TestLoginPage_WithoutALiveSession_IsServed(t *testing.T) {
	t.Parallel()

	srv := newTestServer(t)

	for name, cookie := range map[string]*http.Cookie{
		"no cookie":     nil,
		"a dead cookie": {Name: authpkg.CookieName, Value: "long-gone"}, //nolint:gosec // a fixture cookie
	} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()

			resp := comeBack(t, srv.URL+"/login.html?next=%2Fbots.html", cookie) //nolint:bodyclose // closed in t.Cleanup

			assert.Equal(t, http.StatusOK, resp.StatusCode)
			assert.Empty(t, resp.Header.Get("Location"))
		})
	}
}
