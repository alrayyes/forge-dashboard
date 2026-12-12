package api_test

import (
	"net/http"
	"net/netip"
	"net/url"
	"testing"
	"time"

	"github.com/alrayyes/forge-dashboard/internal/api"
	"github.com/alrayyes/forge-dashboard/internal/oauth"
	"github.com/alrayyes/forge-dashboard/internal/ratelimit"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

// limitedSignIn is signInReady on a server that allows burst sign-in requests
// per address. No proxy is trusted, so the loopback test client is the address.
// The fixture's own passkey registration uses two of them.
func limitedSignIn(t *testing.T, burst int) (*ghConnFixture, *testClock) {
	t.Helper()

	clock := &testClock{now: time.Date(2026, 1, 1, 0, 0, 0, 0, time.UTC)}
	c := newGHConnFixture(t, true, func(d *api.Deps) {
		d.AuthLimiter = ratelimit.New(burst, time.Minute, clock.Now)
		d.TrustedProxies = nil
	})
	c.connect(t)
	optIn(t, c.store, "github")

	return c, clock
}

func TestAuthOAuthCallback_PastTheSignInLimit_SendsTheBrowserToTheLoginPage(t *testing.T) {
	t.Parallel()
	c, _ := limitedSignIn(t, 3)
	f := beginGitHubLogin(t, c, `{}`)

	resp := f.finish(t)

	require.Equal(t, http.StatusSeeOther, resp.StatusCode)
	assert.Equal(t, "/login.html?error=rate_limited&forge=github", resp.Header.Get("Location"))
	assert.Equal(t, "no-referrer", resp.Header.Get("Referrer-Policy"))
	assert.Equal(t, "no-store", resp.Header.Get("Cache-Control"))
	assert.Nil(t, cookieNamed(resp, "forge_dashboard_session"), "no session")
	cleared := cookieNamed(resp, loginCookieName)
	require.NotNil(t, cleared)
	assert.Negative(t, cleared.MaxAge)
}

func TestAuthOAuthCallback_ARefusedAttempt_CannotBeReplayedLater(t *testing.T) {
	t.Parallel()
	c, clock := limitedSignIn(t, 3)
	f := beginGitHubLogin(t, c, `{}`)
	refused := f.finish(t)
	require.Equal(t, "/login.html?error=rate_limited&forge=github", refused.Header.Get("Location"))
	clock.advance(time.Minute)

	// The state is gone, so the request is a connection's, which needs a session.
	resp := f.finish(t)

	assert.Contains(t, resp.Header.Get("Location"), "/login.html?expired=connect")
	assert.Nil(t, cookieNamed(resp, "forge_dashboard_session"), "no session")
}

func TestAuthOAuthCallback_WithinTheSignInLimit_SignsIn(t *testing.T) {
	t.Parallel()
	c, _ := limitedSignIn(t, 4)
	f := beginGitHubLogin(t, c, `{}`)

	resp := f.finish(t)

	assert.Equal(t, "/", resp.Header.Get("Location"))
}

func TestAuthOAuthCallback_AConnection_IsNotCountedAgainstTheSignInLimit(t *testing.T) {
	t.Parallel()
	// Registering the passkey leaves the address nothing: the connect callback
	// inside limitedSignIn and the one below still go through.
	c, _ := limitedSignIn(t, 2)
	state := c.begin(t)

	resp := loginFlow{c: c, state: state}.returnFromGitHub(t, "code=good-code&state="+url.QueryEscape(state), c.cookie)

	assert.NotContains(t, resp.Header.Get("Location"), "rate_limited")
}

func TestAuthOAuthBegin_OneAddressFillingUpSignIns_LeavesOthersAlone(t *testing.T) {
	t.Parallel()
	// No limiter: only the bound on waiting attempts is under test.
	c := behindProxy(t)

	for range oauth.MaxPendingLogins {
		require.Equal(t, http.StatusOK, postFrom(t, c.srv, "/api/v1/auth/oauth/github/begin", "198.51.100.1").status)
	}

	resp := postFrom(t, c.srv, "/api/v1/auth/oauth/github/begin", "203.0.113.7")

	assert.Equal(t, http.StatusOK, resp.status)
}

// behindProxy is an opted-in GitHub sign-in that takes each request's address
// from X-Forwarded-For, with no rate limiter.
func behindProxy(t *testing.T) *ghConnFixture {
	t.Helper()

	c := newGHConnFixture(t, true, func(d *api.Deps) {
		d.TrustedProxies = []netip.Prefix{netip.MustParsePrefix("127.0.0.0/8")}
	})
	linkForge(t, c.store, "github", 42)
	optIn(t, c.store, "github")

	return c
}
