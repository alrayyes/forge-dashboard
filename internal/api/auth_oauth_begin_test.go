package api_test

import (
	"encoding/json"
	"net/http"
	"net/url"
	"strconv"
	"testing"

	"github.com/alrayyes/forge-dashboard/internal/api"
	"github.com/alrayyes/forge-dashboard/internal/oauth"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

const loginCookieName = "__Host-fd_login"

// loginBeginResult is an answer from the begin endpoint, its body already read
// and closed.
type loginBeginResult struct {
	StatusCode int
	Header     http.Header
	cookies    []*http.Cookie
}

func (r loginBeginResult) Cookies() []*http.Cookie { return r.cookies }

// postLoginBegin posts to the begin endpoint as a visitor with no session.
func postLoginBegin(t *testing.T, baseURL, forge, body string) (loginBeginResult, map[string]string) {
	t.Helper()

	resp := doJSON(t, http.MethodPost, baseURL+"/api/v1/auth/oauth/"+forge+"/begin", body, nil)
	defer func() { _ = resp.Body.Close() }()

	var got map[string]string
	_ = readJSON(resp, &got)

	return loginBeginResult{StatusCode: resp.StatusCode, Header: resp.Header, cookies: resp.Cookies()}, got
}

// optedInGitHub is a configured server whose owner linked GitHub and allowed
// signing in with it.
func optedInGitHub(t *testing.T) *ghConnFixture {
	t.Helper()

	c := newGHConnFixture(t, true)
	linkForge(t, c.store, "github", 42)
	optIn(t, c.store, "github")

	return c
}

func TestAuthOAuthBegin_OptedInForge_ReturnsTheForgeURLAndSetsTheBrowserCookie(t *testing.T) {
	t.Parallel()
	c := optedInGitHub(t)

	resp, body := postLoginBegin(t, c.srv.URL, "github", `{}`)

	require.Equal(t, http.StatusOK, resp.StatusCode)
	u, err := url.Parse(body["url"])
	require.NoError(t, err)
	assert.Equal(t, c.gh.server.URL, u.Scheme+"://"+u.Host)
	assert.NotEmpty(t, u.Query().Get("state"))
	assert.Equal(t, "S256", u.Query().Get("code_challenge_method"))
}

func TestAuthOAuthBegin_SetsAHostPrefixedHttpOnlyLaxCookie(t *testing.T) {
	t.Parallel()
	c := optedInGitHub(t)

	resp, _ := postLoginBegin(t, c.srv.URL, "github", `{}`)

	var got *http.Cookie
	for _, ck := range resp.Cookies() {
		if ck.Name == loginCookieName {
			got = ck
		}
	}
	require.NotNil(t, got, "the browser cookie")
	assert.NotEmpty(t, got.Value)
	assert.True(t, got.Secure, "__Host- needs Secure")
	assert.True(t, got.HttpOnly)
	assert.Equal(t, http.SameSiteLaxMode, got.SameSite)
	assert.Equal(t, "/", got.Path)
	assert.Empty(t, got.Domain, "__Host- forbids Domain")
	assert.Equal(t, 600, got.MaxAge)
}

func TestAuthOAuthBegin_AnswersNoStoreSoNothingCachesTheCookie(t *testing.T) {
	t.Parallel()
	c := optedInGitHub(t)

	resp, _ := postLoginBegin(t, c.srv.URL, "github", `{}`)

	assert.Equal(t, "no-store", resp.Header.Get("Cache-Control"))
}

func TestAuthOAuthBegin_ForgeNotOptedIn_IsNotAvailable(t *testing.T) {
	t.Parallel()
	c := newGHConnFixture(t, true)
	linkForge(t, c.store, "github", 42)

	resp, body := postLoginBegin(t, c.srv.URL, "github", `{}`)

	assert.Equal(t, http.StatusNotFound, resp.StatusCode)
	assert.Equal(t, "not_available", body["error"])
}

func TestAuthOAuthBegin_ForgeNotLinked_IsNotAvailable(t *testing.T) {
	t.Parallel()
	c := newGHConnFixture(t, true)

	resp, body := postLoginBegin(t, c.srv.URL, "github", `{}`)

	assert.Equal(t, http.StatusNotFound, resp.StatusCode)
	assert.Equal(t, "not_available", body["error"])
}

func TestAuthOAuthBegin_UnknownForge_IsNotAvailable(t *testing.T) {
	t.Parallel()
	c := optedInGitHub(t)

	resp, body := postLoginBegin(t, c.srv.URL, "gitlab", `{}`)

	assert.Equal(t, http.StatusNotFound, resp.StatusCode)
	assert.Equal(t, "not_available", body["error"])
}

func TestAuthOAuthBegin_ServerWithoutTheForgesClient_IsNotAvailable(t *testing.T) {
	t.Parallel()
	c := newGHConnFixture(t, false)
	linkForge(t, c.store, "github", 42)
	optIn(t, c.store, "github")

	resp, body := postLoginBegin(t, c.srv.URL, "github", `{}`)

	assert.Equal(t, http.StatusNotFound, resp.StatusCode)
	assert.Equal(t, "not_available", body["error"])
}

func TestAuthOAuthBegin_WhileRegistrationIsOpen_IsNotAvailable(t *testing.T) {
	t.Parallel()
	srv, _, _, store := newTestServerWithSettingsStore(t, noSources, false, 0, func(d *api.Deps) {
		d.GitHubOAuth = oauth.NewGitHubAt(t.Context(), "gh-id", "gh-secret", ghConnRedirect, d.SettingsStore,
			oauth.GitHubURLs{Web: "https://github.example", API: "https://github.example"})
	})
	linkForge(t, store, "github", 42)
	optIn(t, store, "github")

	resp, body := postLoginBegin(t, srv.URL, "github", `{}`)

	assert.Equal(t, http.StatusNotFound, resp.StatusCode, "a forge never stands in for the first passkey")
	assert.Equal(t, "not_available", body["error"])
}

func TestAuthOAuthBegin_NextThatLeavesTheSite_IsBadRequest(t *testing.T) {
	t.Parallel()
	c := optedInGitHub(t)

	for _, next := range []string{"https://evil.example/", "//evil.example/", `/\evil.example`, "pulls", "/a\nb"} {
		t.Run(next, func(t *testing.T) {
			t.Parallel()
			body, err := json.Marshal(map[string]string{"next": next})
			require.NoError(t, err)

			resp, got := postLoginBegin(t, c.srv.URL, "github", string(body))

			assert.Equal(t, http.StatusBadRequest, resp.StatusCode)
			assert.Equal(t, "invalid_next", got["error"])
		})
	}
}

func TestAuthOAuthBegin_NextOnThisSite_IsAccepted(t *testing.T) {
	t.Parallel()
	c := optedInGitHub(t)

	resp, _ := postLoginBegin(t, c.srv.URL, "github", `{"next":"/pulls?state=open"}`)

	assert.Equal(t, http.StatusOK, resp.StatusCode)
}

func TestAuthOAuthBegin_PastThePendingCap_IsTooManyRequestsWithRetryAfter(t *testing.T) {
	t.Parallel()
	c := optedInGitHub(t)

	for range oauth.MaxPendingLogins {
		resp, _ := postLoginBegin(t, c.srv.URL, "github", `{}`)
		require.Equal(t, http.StatusOK, resp.StatusCode)
	}

	resp, body := postLoginBegin(t, c.srv.URL, "github", `{}`)

	assert.Equal(t, http.StatusTooManyRequests, resp.StatusCode)
	assert.Equal(t, "rate_limited", body["error"])
	seconds, err := strconv.Atoi(resp.Header.Get("Retry-After"))
	require.NoError(t, err)
	assert.Positive(t, seconds)
}

func TestAuthOAuthBegin_EachAttemptGetsItsOwnBrowserSecret(t *testing.T) {
	t.Parallel()
	c := optedInGitHub(t)

	first, _ := postLoginBegin(t, c.srv.URL, "github", `{}`)
	second, _ := postLoginBegin(t, c.srv.URL, "github", `{}`)

	assert.NotEqual(t, cookieValue(first, loginCookieName), cookieValue(second, loginCookieName))
}

func cookieValue(resp loginBeginResult, name string) string {
	for _, ck := range resp.Cookies() {
		if ck.Name == name {
			return ck.Value
		}
	}

	return ""
}

func TestAuthOAuthBegin_OptedInForgejo_SendsTheBrowserToTheLinkedInstance(t *testing.T) {
	t.Parallel()
	srv, _, _, store := newTestServerWithSettingsStore(t, noSources, false, 0, func(d *api.Deps) {
		d.ForgejoOAuth = oauth.NewForgejo(t.Context(), "fj-id", "fj-secret",
			testOrigin+"/api/v1/connections/forgejo/callback", d.SettingsStore)
	})
	registerViaRealCeremony(t, srv)
	linkForge(t, store, "forgejo", 7)
	optIn(t, store, "forgejo")

	resp, body := postLoginBegin(t, srv.URL, "forgejo", `{}`)

	require.Equal(t, http.StatusOK, resp.StatusCode)
	u, err := url.Parse(body["url"])
	require.NoError(t, err)
	assert.Equal(t, "forgejo.example", u.Host, "the instance the link names, never one from the request")
	assert.Equal(t, "/login/oauth/authorize", u.Path)
}
