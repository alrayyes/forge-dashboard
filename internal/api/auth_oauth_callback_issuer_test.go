package api_test

import (
	"net/http"
	"net/url"
	"strings"
	"testing"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

// forgejoLogin links the fake instance's account, opts it in and begins a
// sign-in. It returns the state and the cookie of a browser with no session.
func forgejoLogin(t *testing.T, c *connFixture) (state string, browser *http.Cookie) {
	t.Helper()

	c.connect(t)
	optIn(t, c.store, "forgejo")

	resp, got := postLoginBegin(t, c.srv.URL, "forgejo", `{}`)
	require.Equal(t, http.StatusOK, resp.StatusCode)
	u, err := url.Parse(got["url"])
	require.NoError(t, err)

	c.forge.mu.Lock()
	c.forge.challenge = u.Query().Get("code_challenge")
	c.forge.mu.Unlock()

	browser = cookieNamed(resp, loginCookieName)
	require.NotNil(t, browser)

	return url.QueryEscape(u.Query().Get("state")), browser
}

func forgejoLoginCallback(t *testing.T, c *connFixture, query string, browser *http.Cookie) *http.Response {
	t.Helper()

	req, err := http.NewRequest(http.MethodGet, c.srv.URL+"/api/v1/connections/forgejo/callback?"+query, nil)
	require.NoError(t, err)
	req.AddCookie(browser)
	client := testClient(t)
	client.CheckRedirect = func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse }
	resp, err := client.Do(req)
	require.NoError(t, err)
	t.Cleanup(func() { _ = resp.Body.Close() })

	return resp
}

// RFC 9207: a callback's iss, when there is one, must be the instance the
// sign-in began on. Forgejo sends none today, so none must still work.
func TestAuthOAuthCallback_ForgejoIssuer(t *testing.T) {
	t.Parallel()

	for name, tt := range map[string]struct {
		iss      string
		wantPath string
		session  bool
	}{
		"no iss, as Forgejo sends today": {"", "/", true},
		"the instance's own":             {"{instance}", "/", true},
		"another issuer":                 {"https://evil.example", "/login.html?error=not_linked&forge=forgejo", false},
	} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()

			c := newConnFixture(t, true)
			state, browser := forgejoLogin(t, c)
			query := "code=good-code&state=" + state
			if tt.iss != "" {
				iss := strings.ReplaceAll(tt.iss, "{instance}", c.forge.server.URL)
				query += "&iss=" + url.QueryEscape(iss)
			}
			before := len(c.forge.received())

			resp := forgejoLoginCallback(t, c, query, browser)
			defer func() { _ = resp.Body.Close() }()

			assert.Equal(t, tt.wantPath, resp.Header.Get("Location"))
			assert.Equal(t, tt.session, cookieNamed(loginBeginResult{cookies: resp.Cookies()}, "forge_dashboard_session") != nil)

			if !tt.session {
				assert.Len(t, c.forge.received(), before, "the code was never exchanged")
			}
		})
	}
}
