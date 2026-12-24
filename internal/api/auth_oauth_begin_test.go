package api_test

import (
	"encoding/json"
	"net/http"
	"net/url"
	"strconv"
	"strings"
	"testing"

	"github.com/alrayyes/forge-dashboard/internal/api"
	"github.com/alrayyes/forge-dashboard/internal/oauth"
	settingspkg "github.com/alrayyes/forge-dashboard/internal/settings"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
	"golang.org/x/oauth2"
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
}

func TestAuthOAuthBegin_URLCarriesStateAndPKCE(t *testing.T) {
	t.Parallel()
	c := optedInGitHub(t)

	_, body := postLoginBegin(t, c.srv.URL, "github", `{}`)

	u, err := url.Parse(body["url"])
	require.NoError(t, err)
	assert.NotEmpty(t, u.Query().Get("state"))
	assert.Equal(t, "S256", u.Query().Get("code_challenge_method"))
}

// loginCookie begins a sign-in and returns the browser cookie it set.
func loginCookie(t *testing.T) *http.Cookie {
	t.Helper()
	c := optedInGitHub(t)

	resp, _ := postLoginBegin(t, c.srv.URL, "github", `{}`)

	for _, ck := range resp.Cookies() {
		if ck.Name == loginCookieName {
			return ck
		}
	}
	require.Fail(t, "no browser cookie was set")

	return nil
}

func TestAuthOAuthBegin_Cookie(t *testing.T) {
	t.Parallel()

	tests := []struct {
		name string
		ok   func(ck *http.Cookie) bool
	}{
		{"has a value", func(ck *http.Cookie) bool { return ck.Value != "" }},
		{"is Secure, which __Host- requires", func(ck *http.Cookie) bool { return ck.Secure }},
		{"is HttpOnly", func(ck *http.Cookie) bool { return ck.HttpOnly }},
		{"is SameSite=Lax so the forge's redirect carries it", func(ck *http.Cookie) bool {
			return ck.SameSite == http.SameSiteLaxMode
		}},
		{"is on Path=/", func(ck *http.Cookie) bool { return ck.Path == "/" }},
		{"names no Domain, which __Host- forbids", func(ck *http.Cookie) bool { return ck.Domain == "" }},
		{"lives as long as the attempt", func(ck *http.Cookie) bool {
			return ck.MaxAge == int(oauth.AttemptTTL.Seconds())
		}},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			t.Parallel()
			assert.True(t, tt.ok(loginCookie(t)))
		})
	}
}

func TestAuthOAuthBegin_NonJSONBody_IsBadRequest(t *testing.T) {
	t.Parallel()
	c := optedInGitHub(t)

	resp, body := postLoginBegin(t, c.srv.URL, "github", `not json`)

	assert.Equal(t, http.StatusBadRequest, resp.StatusCode)
	assert.Equal(t, "invalid_request", body["error"])
}

func TestAuthOAuthBegin_NextOverTheLengthLimit_IsBadRequest(t *testing.T) {
	t.Parallel()
	c := optedInGitHub(t)
	raw, err := json.Marshal(map[string]string{"next": "/" + strings.Repeat("a", 2048)})
	require.NoError(t, err)

	resp, body := postLoginBegin(t, c.srv.URL, "github", string(raw))

	assert.Equal(t, http.StatusBadRequest, resp.StatusCode)
	assert.Equal(t, "invalid_next", body["error"])
}

func TestAuthOAuthBegin_EmptyBody_IsAccepted(t *testing.T) {
	t.Parallel()
	c := optedInGitHub(t)

	resp, _ := postLoginBegin(t, c.srv.URL, "github", ``)

	assert.Equal(t, http.StatusOK, resp.StatusCode)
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
	c := behindProxy(t)
	for i := range oauth.MaxPendingLogins {
		addr := "198.51.100." + strconv.Itoa(i/oauth.MaxPendingLoginsPerClient)
		require.Equal(t, http.StatusOK, postFrom(t, c.srv, "/api/v1/auth/oauth/github/begin", addr).status)
	}

	resp := postFrom(t, c.srv, "/api/v1/auth/oauth/github/begin", "203.0.113.7")

	assert.Equal(t, http.StatusTooManyRequests, resp.status)
	assert.Contains(t, string(resp.body), `"rate_limited"`)
	seconds, err := strconv.Atoi(resp.retryAfter)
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
		d.ForgejoOAuth = oauth.NewForgejo(t.Context(),
			testOrigin+"/api/v1/connections/forgejo/callback", d.SettingsStore)
		d.ForgejoOAuth.UseClientStore(d.SettingsStore)
	})
	registerViaRealCeremony(t, srv)
	require.NoError(t, store.SaveForgejoLink(t.Context(), settingspkg.ForgejoLink{
		Instance: "https://forgejo.example", AccountID: 7, ClientID: "owners-client",
		Token: &oauth2.Token{AccessToken: "a", RefreshToken: "r"},
	}))
	optIn(t, store, "forgejo")

	resp, body := postLoginBegin(t, srv.URL, "forgejo", `{}`)

	require.Equal(t, http.StatusOK, resp.StatusCode)
	u, err := url.Parse(body["url"])
	require.NoError(t, err)
	assert.Equal(t, "forgejo.example", u.Host, "the instance the link names, never one from the request")
	assert.Equal(t, "/login/oauth/authorize", u.Path)
}
