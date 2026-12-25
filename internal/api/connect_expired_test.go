package api_test

import (
	"net/http"
	"net/url"
	"testing"

	authpkg "github.com/alrayyes/forge-dashboard/internal/auth"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

const (
	expiredToSetup    = "/login.html?expired=connect&next=%2Fsetup"
	expiredToSettings = "/login.html?expired=connect&next=%2Fsettings.html%23connections"
	expiredToAccount  = "/login.html?expired=connect&next=%2Faccount.html"
)

// comeBack is the forge sending a browser back, holding cookie when it is not
// nil. It does not follow the redirect.
func comeBack(t *testing.T, target string, cookie *http.Cookie) *http.Response {
	t.Helper()

	req, err := http.NewRequest(http.MethodGet, target, nil)
	require.NoError(t, err)

	if cookie != nil {
		req.AddCookie(cookie)
	}

	client := testClient(t)
	client.CheckRedirect = func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse }
	resp, err := client.Do(req)
	require.NoError(t, err)
	t.Cleanup(func() { _ = resp.Body.Close() })

	return resp
}

// startedState starts a sign-in from the Settings page and returns its state.
func startedState(t *testing.T, target, body string, cookie *http.Cookie) string {
	t.Helper()

	resp := doJSON(t, http.MethodPost, target, body, cookie)
	defer func() { _ = resp.Body.Close() }()

	var start struct {
		AuthorizeURL string `json:"authorizeUrl"`
	}
	require.NoError(t, readJSON(resp, &start))
	u, err := url.Parse(start.AuthorizeURL)
	require.NoError(t, err)

	return url.QueryEscape(u.Query().Get("state"))
}

func TestForgeReturn_WithoutASession_GoesToSignIn(t *testing.T) {
	t.Parallel()

	paths := map[string]string{
		"the Forgejo callback": "/api/v1/connections/forgejo/callback?code=THE-CODE&state=THE-STATE",
		"the GitHub callback":  "/api/v1/connections/github/callback?code=THE-CODE&state=THE-STATE",
		"the app created":      "/api/v1/connections/github/app/created?code=THE-CODE&state=THE-STATE",
		"the app installed":    "/api/v1/connections/github/installed?installation_id=100&setup_action=install&state=setup",
	}
	cookies := map[string]*http.Cookie{
		"no cookie":     nil,
		"a dead cookie": {Name: authpkg.CookieName, Value: "long-gone"}, //nolint:gosec // a fixture cookie
	}

	for name, path := range paths {
		for holding, cookie := range cookies {
			t.Run(name+" with "+holding, func(t *testing.T) {
				t.Parallel()

				srv := newTestServer(t)

				resp := comeBack(t, srv.URL+path, cookie) //nolint:bodyclose // the helper closes the body in t.Cleanup

				assert.Equal(t, http.StatusSeeOther, resp.StatusCode)
				assert.Equal(t, expiredToSetup, resp.Header.Get("Location"))
			})
		}
	}
}

func TestForgeReturn_WithoutASession_ReturnsToWhereTheSignInStarted(t *testing.T) {
	t.Parallel()

	t.Run("Forgejo from Settings", func(t *testing.T) {
		t.Parallel()

		c := newConnFixture(t, true)
		state := startedState(t, c.srv.URL+"/api/v1/connections/forgejo",
			`{"instanceUrl":"`+c.forge.server.URL+`","clientId":"client-id","returnTo":"settings"}`, c.cookie)

		back := comeBack(t, c.srv.URL+"/api/v1/connections/forgejo/callback?code=c&state="+state, nil) //nolint:bodyclose // closed in t.Cleanup

		assert.Equal(t, expiredToSettings, back.Header.Get("Location"))
	})

	t.Run("GitHub from Settings", func(t *testing.T) {
		t.Parallel()

		c := newGHConnFixture(t, true)
		state := startedState(t, c.srv.URL+"/api/v1/connections/github", `{"returnTo":"settings"}`, c.cookie)

		back := comeBack(t, c.srv.URL+"/api/v1/connections/github/callback?code=c&state="+state, nil) //nolint:bodyclose // closed in t.Cleanup

		assert.Equal(t, expiredToSettings, back.Header.Get("Location"))
	})

	t.Run("GitHub from Account", func(t *testing.T) {
		t.Parallel()

		c := newGHConnFixture(t, true)
		state := startedState(t, c.srv.URL+"/api/v1/connections/github", `{"returnTo":"account"}`, c.cookie)

		back := comeBack(t, c.srv.URL+"/api/v1/connections/github/callback?code=c&state="+state, nil) //nolint:bodyclose // closed in t.Cleanup

		assert.Equal(t, expiredToAccount, back.Header.Get("Location"))
	})

	t.Run("an App installed outside the setup page", func(t *testing.T) {
		t.Parallel()

		srv := newTestServer(t)

		back := comeBack(t, srv.URL+"/api/v1/connections/github/installed?installation_id=100&setup_action=install", nil) //nolint:bodyclose // closed in t.Cleanup

		assert.Equal(t, expiredToSettings, back.Header.Get("Location"))
	})

	t.Run("a created app from Settings", func(t *testing.T) {
		t.Parallel()

		f := newManifestFixture(t, boardOrigin)
		state := stateOf(t, f.start(t, `{"webhook":false,"returnTo":"settings"}`).PostURL)

		back := comeBack(t, f.srv+createdURL+"?code=c&state="+state, nil) //nolint:bodyclose // closed in t.Cleanup

		assert.Equal(t, expiredToSettings, back.Header.Get("Location"))
	})
}

func TestForgeReturn_WithADeadAPITokenAndNoCookie_Is401(t *testing.T) {
	t.Parallel()

	srv := newTestServer(t)

	resp := doWithBearer(t, http.MethodGet, srv.URL+"/api/v1/connections/github/callback?code=c&state=s", "", "not-a-token")
	_ = resp.Body.Close()

	assert.Equal(t, http.StatusUnauthorized, resp.StatusCode)
}
