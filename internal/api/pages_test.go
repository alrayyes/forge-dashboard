package api_test

import (
	"net/http"
	"testing"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

// A page that shows account data is bounced to the login page for a visitor
// with no session, instead of being served as an empty shell (#827 adds
// /issues.html to the list).
func TestPages_RequireASession(t *testing.T) {
	t.Parallel()

	srv := newTestServer(t)
	client := &http.Client{Transport: testClient(t).Transport, CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse }}

	// The login page checks next before it follows it; the server only says
	// where the visitor was going.
	for path, location := range map[string]string{
		"/":                       "/login.html",
		"/?q=x":                   "/login.html?next=%2F%3Fq%3Dx",
		"/issues.html":            "/login.html?next=%2Fissues.html",
		"/needs-you.html":         "/login.html?next=%2Fneeds-you.html",
		"/insights.html":          "/login.html?next=%2Finsights.html",
		"/milestones.html":        "/login.html?next=%2Fmilestones.html",
		"/audit-log.html":         "/login.html?next=%2Faudit-log.html",
		"/releases.html":          "/login.html?next=%2Freleases.html",
		"/bots.html":              "/login.html?next=%2Fbots.html",
		"/pull-requests.html?q=a": "/login.html?next=%2Fpull-requests.html%3Fq%3Da",
		"/settings.html":          "/login.html?next=%2Fsettings.html",
		"/account":                "/login.html?next=%2Faccount",
		"/account.html":           "/login.html?next=%2Faccount.html",
		"/setup":                  "/login.html?next=%2Fsetup",
		"/setup.html":             "/login.html?next=%2Fsetup.html",
		"/changelog.html":         "/login.html?next=%2Fchangelog.html",
		"/changelog.json":         "/login.html?next=%2Fchangelog.json",
		"/changelog-older.json":   "/login.html?next=%2Fchangelog-older.json",
	} {
		t.Run(path, func(t *testing.T) {
			t.Parallel()

			resp, err := client.Get(srv.URL + path)
			require.NoError(t, err)
			defer func() { _ = resp.Body.Close() }()

			assert.Equal(t, http.StatusFound, resp.StatusCode)
			assert.Equal(t, location, resp.Header.Get("Location"))
		})
	}
}

// The changelog's newest entry is the running version, so the page and its
// data need a session too (#4426). A signed-in visitor is not bounced.
func TestChangelog_WithASession_IsNotBounced(t *testing.T) {
	t.Parallel()

	srv := newTestServer(t)
	sessionCookie, _, _ := registerViaRealCeremony(t, srv)
	client := &http.Client{Transport: testClient(t).Transport, CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse }}

	for _, path := range []string{"/changelog.html", "/changelog.json", "/changelog-older.json"} {
		t.Run(path, func(t *testing.T) {
			t.Parallel()

			req, err := http.NewRequestWithContext(t.Context(), http.MethodGet, srv.URL+path, nil)
			require.NoError(t, err)
			req.AddCookie(sessionCookie)
			resp, err := client.Do(req)
			require.NoError(t, err)
			defer func() { _ = resp.Body.Close() }()

			assert.NotEqual(t, http.StatusFound, resp.StatusCode)
			assert.Empty(t, resp.Header.Get("Location"))
		})
	}
}

// The Admin page held the user list and the invites, which are gone, so its
// address is an ordinary 404 now instead of a page behind a login.
func TestAdminPage_IsGone(t *testing.T) {
	t.Parallel()

	srv := newTestServer(t)
	client := &http.Client{Transport: testClient(t).Transport, CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse }}

	for _, path := range []string{
		"/admin.html", "/admin.js",
		// No file is built for these (#8466).
		"/app.js", "/settings.js", "/insights.js",
		// Old addresses of pages that moved (#8466).
		"/main-branches.html", "/webhooks.html", "/webhooks",
	} {
		t.Run(path, func(t *testing.T) {
			t.Parallel()

			resp, err := client.Get(srv.URL + path)
			require.NoError(t, err)
			defer func() { _ = resp.Body.Close() }()

			assert.Equal(t, http.StatusNotFound, resp.StatusCode)
		})
	}
}
