package oauth_test

import (
	"net/url"
	"testing"
	"time"

	"github.com/alrayyes/forge-dashboard/internal/oauth"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
	"golang.org/x/oauth2"
)

func forgeEndpoint(f *fakeForge) oauth2.Endpoint {
	return oauth2.Endpoint{
		AuthURL:  "https://forge.example.com/login/oauth/authorize",
		TokenURL: f.server.URL + "/login/oauth/access_token",
	}
}

func beginLogin(t *testing.T, flow *oauth.Flow, forge *fakeForge) (state, browser string) {
	t.Helper()

	raw, browser, err := flow.BeginLogin(forgeEndpoint(forge), "https://git.example.com", "/pulls")
	require.NoError(t, err)

	u, err := url.Parse(raw)
	require.NoError(t, err)

	return u.Query().Get("state"), browser
}

func TestFlow_BeginLogin_HandsBackABrowserSecretPerAttempt(t *testing.T) {
	t.Parallel()

	forge := newFakeForge(t)
	flow := newFlow(t, forge, time.Now)
	_, first := beginLogin(t, flow, forge)
	_, second := beginLogin(t, flow, forge)

	assert.NotEmpty(t, first)
	assert.NotEqual(t, first, second)
}

func TestFlow_CompleteLogin_ExchangesForTheBrowserThatBegan(t *testing.T) {
	t.Parallel()

	forge := newFakeForge(t)
	flow := newFlow(t, forge, time.Now)
	state, browser := beginLogin(t, flow, forge)

	token, got, err := flow.CompleteLogin(t.Context(), state, browser, "the-code")

	require.NoError(t, err)
	assert.Equal(t, "access-1", token.AccessToken)
	assert.Equal(t, "https://git.example.com", got.Instance)
	assert.Equal(t, "/pulls", got.Next)
}

func TestFlow_BeginLoginAs_UsesTheNamedPublicClient(t *testing.T) {
	t.Parallel()

	forge := newFakeForge(t)
	flow := newFlow(t, forge, time.Now)

	raw, _, err := flow.BeginLoginAs(forgeEndpoint(forge), "https://git.example.com", "public-id", []string{"read:user"}, "")
	require.NoError(t, err)

	u, err := url.Parse(raw)
	require.NoError(t, err)
	assert.Equal(t, "public-id", u.Query().Get("client_id"))
	assert.Equal(t, "read:user", u.Query().Get("scope"))
}

func TestFlow_CompleteLogin_FromAnotherBrowser_IsInvalidAndSpendsTheState(t *testing.T) {
	t.Parallel()

	forge := newFakeForge(t)
	flow := newFlow(t, forge, time.Now)
	state, browser := beginLogin(t, flow, forge)

	_, _, err := flow.CompleteLogin(t.Context(), state, "someone-elses", "the-code")
	require.ErrorIs(t, err, oauth.ErrInvalidState)

	_, _, err = flow.CompleteLogin(t.Context(), state, browser, "the-code")
	require.ErrorIs(t, err, oauth.ErrInvalidState, "a wrong guess burns the attempt")
	assert.Empty(t, forge.exchanges(), "nothing reached the token endpoint")
}

func TestFlow_CompleteLogin_WithNoBrowserSecret_IsInvalid(t *testing.T) {
	t.Parallel()

	forge := newFakeForge(t)
	flow := newFlow(t, forge, time.Now)
	state, _ := beginLogin(t, flow, forge)

	_, _, err := flow.CompleteLogin(t.Context(), state, "", "the-code")

	assert.ErrorIs(t, err, oauth.ErrInvalidState)
}

func TestFlow_Complete_OnALoginState_IsInvalidAndNeverExchanges(t *testing.T) {
	t.Parallel()

	forge := newFakeForge(t)
	flow := newFlow(t, forge, time.Now)
	state, _ := beginLogin(t, flow, forge)

	_, err := flow.Complete(t.Context(), state, "the-code")

	require.ErrorIs(t, err, oauth.ErrInvalidState)
	assert.Empty(t, forge.exchanges())
}

func TestFlow_CompleteLogin_OnAConnectState_IsInvalidAndNeverExchanges(t *testing.T) {
	t.Parallel()

	forge := newFakeForge(t)
	flow := newFlow(t, forge, time.Now)
	q := begin(t, flow)

	_, _, err := flow.CompleteLogin(t.Context(), q.Get("state"), "any", "the-code")

	require.ErrorIs(t, err, oauth.ErrInvalidState)
	assert.Empty(t, forge.exchanges())
}

func TestFlow_BeginLogin_PastTheCap_IsRefusedUntilOneExpires(t *testing.T) {
	t.Parallel()

	now := time.Now()
	flow := newFlow(t, newFakeForge(t), func() time.Time { return now })

	for range oauth.MaxPendingLogins {
		_, _, err := flow.BeginLogin(oauth2.Endpoint{}, "", "")
		require.NoError(t, err)
	}

	_, _, err := flow.BeginLogin(oauth2.Endpoint{}, "", "")
	require.ErrorIs(t, err, oauth.ErrTooManyPending)

	now = now.Add(11 * time.Minute)
	_, _, err = flow.BeginLogin(oauth2.Endpoint{}, "", "")
	assert.NoError(t, err, "expired attempts make room")
}

func TestFlow_BeginLogin_DoesNotCrowdOutConnectAttempts(t *testing.T) {
	t.Parallel()

	flow := newFlow(t, newFakeForge(t), time.Now)

	for range oauth.MaxPendingLogins {
		_, _, err := flow.BeginLogin(oauth2.Endpoint{}, "", "")
		require.NoError(t, err)
	}

	assert.NotEmpty(t, begin(t, flow).Get("state"))
}
