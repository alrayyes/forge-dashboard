package api_test

import (
	"net/http"
	"net/url"
	"testing"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

// loginFlow is a sign-in begun in a browser that has no session.
type loginFlow struct {
	c       *ghConnFixture
	state   string
	browser *http.Cookie
}

// signInReady links the fake GitHub account (id 1001) and opts it in.
func signInReady(t *testing.T) *ghConnFixture {
	t.Helper()

	c := newGHConnFixture(t, true)
	c.connect(t)
	optIn(t, c.store, "github")

	return c
}

func beginGitHubLogin(t *testing.T, c *ghConnFixture, body string) loginFlow {
	t.Helper()

	resp, got := postLoginBegin(t, c.srv.URL, "github", body)
	require.Equal(t, http.StatusOK, resp.StatusCode)
	u, err := url.Parse(got["url"])
	require.NoError(t, err)

	c.gh.mu.Lock()
	c.gh.challenge = u.Query().Get("code_challenge")
	c.gh.mu.Unlock()

	var browser *http.Cookie
	for _, ck := range resp.Cookies() {
		if ck.Name == loginCookieName {
			browser = ck
		}
	}
	require.NotNil(t, browser)

	return loginFlow{c: c, state: u.Query().Get("state"), browser: browser}
}

// returnFromGitHub is the browser coming back to the callback, carrying the
// cookies given and no session.
func (f loginFlow) returnFromGitHub(t *testing.T, query string, cookies ...*http.Cookie) loginBeginResult {
	t.Helper()

	req, err := http.NewRequest(http.MethodGet, f.c.srv.URL+"/api/v1/connections/github/callback?"+query, nil)
	require.NoError(t, err)
	for _, ck := range cookies {
		req.AddCookie(ck)
	}
	client := testClient(t)
	client.CheckRedirect = func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse }
	resp, err := client.Do(req)
	require.NoError(t, err)
	defer func() { _ = resp.Body.Close() }()

	return loginBeginResult{StatusCode: resp.StatusCode, Header: resp.Header, cookies: resp.Cookies()}
}

func (f loginFlow) finish(t *testing.T) loginBeginResult {
	t.Helper()

	return f.returnFromGitHub(t, "code=good-code&state="+url.QueryEscape(f.state), f.browser)
}

func cookieNamed(resp loginBeginResult, name string) *http.Cookie {
	for _, ck := range resp.Cookies() {
		if ck.Name == name {
			return ck
		}
	}

	return nil
}

func sessionStatus(t *testing.T, c *ghConnFixture, session *http.Cookie) int {
	t.Helper()

	resp := doJSON(t, http.MethodGet, c.srv.URL+"/api/v1/auth/session", "", session)
	defer func() { _ = resp.Body.Close() }()

	return resp.StatusCode
}

func TestAuthOAuthCallback_LinkedOptedInAccount_SendsTheBrowserOn(t *testing.T) {
	t.Parallel()
	f := beginGitHubLogin(t, signInReady(t), `{"next":"/pulls"}`)

	resp := f.finish(t)

	require.Equal(t, http.StatusSeeOther, resp.StatusCode)
	assert.Equal(t, "/pulls", resp.Header.Get("Location"))
}

func TestAuthOAuthCallback_WithoutNext_GoesToTheHomePage(t *testing.T) {
	t.Parallel()
	f := beginGitHubLogin(t, signInReady(t), `{}`)

	resp := f.finish(t)

	assert.Equal(t, "/", resp.Header.Get("Location"))
}

func TestAuthOAuthCallback_LinkedOptedInAccount_StartsASession(t *testing.T) {
	t.Parallel()
	f := beginGitHubLogin(t, signInReady(t), `{}`)

	resp := f.finish(t)

	session := cookieNamed(resp, "forge_dashboard_session")
	require.NotNil(t, session, "a session cookie")
	assert.Equal(t, http.StatusOK, sessionStatus(t, f.c, session))
}

func TestAuthOAuthCallback_Success_KeepsTheReferrerOffTheNextPage(t *testing.T) {
	t.Parallel()
	f := beginGitHubLogin(t, signInReady(t), `{}`)

	resp := f.finish(t)

	assert.Equal(t, "no-referrer", resp.Header.Get("Referrer-Policy"))
}

func TestAuthOAuthCallback_Success_ClearsTheBrowserCookie(t *testing.T) {
	t.Parallel()
	f := beginGitHubLogin(t, signInReady(t), `{}`)

	resp := f.finish(t)

	cleared := cookieNamed(resp, loginCookieName)
	require.NotNil(t, cleared)
	assert.Negative(t, cleared.MaxAge)
}

func TestAuthOAuthCallback_Success_IsNeverCached(t *testing.T) {
	t.Parallel()
	f := beginGitHubLogin(t, signInReady(t), `{}`)

	resp := f.finish(t)

	assert.Equal(t, "no-store", resp.Header.Get("Cache-Control"))
}

func TestAuthOAuthCallback_Success_SavesNoToken(t *testing.T) {
	t.Parallel()
	c := signInReady(t)
	before := c.rows(t)
	f := beginGitHubLogin(t, c, `{}`)

	f.finish(t)

	assert.Equal(t, before, c.rows(t), "the stored link is untouched")
}

func TestAuthOAuthCallback_StateWorksOnce(t *testing.T) {
	t.Parallel()
	f := beginGitHubLogin(t, signInReady(t), `{}`)
	f.finish(t)

	resp := f.finish(t)

	assert.Nil(t, cookieNamed(resp, "forge_dashboard_session"), "a spent state starts no session")
}

func TestAuthOAuthCallback_OtherBrowser_IsInvalidState(t *testing.T) {
	t.Parallel()
	f := beginGitHubLogin(t, signInReady(t), `{}`)
	other := &http.Cookie{Name: loginCookieName, Value: "not-the-secret", Secure: true, HttpOnly: true, SameSite: http.SameSiteLaxMode}

	resp := f.returnFromGitHub(t, "code=good-code&state="+url.QueryEscape(f.state), other)

	assert.Equal(t, "/login.html?error=invalid_state&forge=github", resp.Header.Get("Location"))
}

func TestAuthOAuthCallback_OtherBrowser_StartsNoSession(t *testing.T) {
	t.Parallel()
	f := beginGitHubLogin(t, signInReady(t), `{}`)

	resp := f.returnFromGitHub(t, "code=good-code&state="+url.QueryEscape(f.state))

	assert.Nil(t, cookieNamed(resp, "forge_dashboard_session"))
}

func TestAuthOAuthCallback_NoBrowserCookie_IsInvalidState(t *testing.T) {
	t.Parallel()
	f := beginGitHubLogin(t, signInReady(t), `{}`)

	resp := f.returnFromGitHub(t, "code=good-code&state="+url.QueryEscape(f.state))

	assert.Equal(t, "/login.html?error=invalid_state&forge=github", resp.Header.Get("Location"))
}

func TestAuthOAuthCallback_WrongBrowser_SpendsTheState(t *testing.T) {
	t.Parallel()
	f := beginGitHubLogin(t, signInReady(t), `{}`)
	f.returnFromGitHub(t, "code=good-code&state="+url.QueryEscape(f.state))

	resp := f.finish(t)

	assert.Nil(t, cookieNamed(resp, "forge_dashboard_session"), "a spent state starts no session")
}

func TestAuthOAuthCallback_ForgeDenied_IsAccessDenied(t *testing.T) {
	t.Parallel()
	f := beginGitHubLogin(t, signInReady(t), `{}`)

	resp := f.returnFromGitHub(t, "error=access_denied&state="+url.QueryEscape(f.state), f.browser)

	assert.Equal(t, "/login.html?error=access_denied&forge=github", resp.Header.Get("Location"))
}

func TestAuthOAuthCallback_ForgeDenied_SpendsTheState(t *testing.T) {
	t.Parallel()
	f := beginGitHubLogin(t, signInReady(t), `{}`)
	f.returnFromGitHub(t, "error=access_denied&state="+url.QueryEscape(f.state), f.browser)

	resp := f.finish(t)

	assert.Nil(t, cookieNamed(resp, "forge_dashboard_session"), "a spent state starts no session")
}

func TestAuthOAuthCallback_CodeRefused_IsExchangeFailed(t *testing.T) {
	t.Parallel()
	f := beginGitHubLogin(t, signInReady(t), `{}`)

	resp := f.returnFromGitHub(t, "code=bad-code&state="+url.QueryEscape(f.state), f.browser)

	assert.Equal(t, "/login.html?error=exchange_failed&forge=github", resp.Header.Get("Location"))
}

func TestAuthOAuthCallback_ForgeNotAnswering_IsForgeUnreachable(t *testing.T) {
	t.Parallel()

	cases := map[string]func(*fakeGitHubHost){
		"code exchange dropped": func(gh *fakeGitHubHost) { gh.tokenStatus.Store(-1) },
		"code exchange 502":     func(gh *fakeGitHubHost) { gh.tokenStatus.Store(http.StatusBadGateway) },
		"account read dropped":  func(gh *fakeGitHubHost) { gh.userStatus.Store(-1) },
		"account read 503":      func(gh *fakeGitHubHost) { gh.userStatus.Store(http.StatusServiceUnavailable) },
	}

	for name, breakForge := range cases {
		t.Run(name, func(t *testing.T) {
			t.Parallel()
			c := signInReady(t)
			f := beginGitHubLogin(t, c, `{}`)
			breakForge(c.gh)

			resp := f.finish(t)

			assert.Equal(t, "/login.html?error=forge_unreachable&forge=github", resp.Header.Get("Location"))
			assert.Nil(t, cookieNamed(resp, "forge_dashboard_session"))
		})
	}
}

func TestAuthOAuthCallback_AccountReadRefused_IsAccountUnreadable(t *testing.T) {
	t.Parallel()
	c := signInReady(t)
	f := beginGitHubLogin(t, c, `{}`)
	c.gh.userStatus.Store(http.StatusForbidden)

	resp := f.finish(t)

	assert.Equal(t, "/login.html?error=account_unreadable&forge=github", resp.Header.Get("Location"))
}

func TestAuthOAuthCallback_LinkTheForgeRejected_NeedsReconnect(t *testing.T) {
	t.Parallel()
	c := signInReady(t)
	require.NoError(t, c.store.MarkOAuthNeedsSignIn(t.Context(), "github"))
	f := beginGitHubLogin(t, c, `{}`)

	resp := f.finish(t)

	assert.Equal(t, "/login.html?error=needs_reconnect&forge=github", resp.Header.Get("Location"))
	assert.Nil(t, cookieNamed(resp, "forge_dashboard_session"))
}

// Only the linked account is told the link is broken.
func TestAuthOAuthCallback_AnotherAccountOnARejectedLink_IsNotLinked(t *testing.T) {
	t.Parallel()
	c := signInReady(t)
	linkForge(t, c.store, "github", 7)
	optIn(t, c.store, "github")
	require.NoError(t, c.store.MarkOAuthNeedsSignIn(t.Context(), "github"))
	f := beginGitHubLogin(t, c, `{}`)

	resp := f.finish(t)

	assert.Equal(t, "/login.html?error=not_linked&forge=github", resp.Header.Get("Location"))
}

func TestAuthOAuthCallback_AnotherAccountOnTheForge_IsNotLinked(t *testing.T) {
	t.Parallel()
	c := signInReady(t)
	// The link names account 7; the forge answers 1001.
	linkForge(t, c.store, "github", 7)
	optIn(t, c.store, "github")
	f := beginGitHubLogin(t, c, `{}`)

	resp := f.finish(t)

	assert.Equal(t, "/login.html?error=not_linked&forge=github", resp.Header.Get("Location"))
}

func TestAuthOAuthCallback_AnotherAccountOnTheForge_StartsNoSession(t *testing.T) {
	t.Parallel()
	c := signInReady(t)
	linkForge(t, c.store, "github", 7)
	optIn(t, c.store, "github")
	f := beginGitHubLogin(t, c, `{}`)

	resp := f.finish(t)

	assert.Nil(t, cookieNamed(resp, "forge_dashboard_session"))
}

func TestAuthOAuthCallback_OptedOutSinceBegin_IsNotAvailable(t *testing.T) {
	t.Parallel()
	c := signInReady(t)
	f := beginGitHubLogin(t, c, `{}`)
	require.NoError(t, c.store.SetSignIn(t.Context(), "github", false))

	resp := f.finish(t)

	assert.Equal(t, "/login.html?error=not_available&forge=github", resp.Header.Get("Location"))
}

func TestAuthOAuthCallback_ConnectStateWithASession_StillConnects(t *testing.T) {
	t.Parallel()
	c := newGHConnFixture(t, true)

	resp := c.callback(t, "code=good-code&state="+url.QueryEscape(c.begin(t)))
	defer func() { _ = resp.Body.Close() }()

	assert.Equal(t, http.StatusSeeOther, resp.StatusCode)
	assert.Equal(t, "/setup", resp.Header.Get("Location"))
}
