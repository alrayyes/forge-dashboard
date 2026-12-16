package oauth_test

import (
	"net/url"
	"strconv"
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

	raw, browser, err := flow.BeginLogin(forgeEndpoint(forge), "https://git.example.com", "198.51.100.1", "/pulls")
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

	raw, _, err := flow.BeginLoginAs(forgeEndpoint(forge), "https://git.example.com", "public-id", []string{"read:user"}, "198.51.100.1", "")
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

	fillLogins(t, flow)

	_, _, err := flow.BeginLogin(oauth2.Endpoint{}, "", "203.0.113.7", "")
	require.ErrorIs(t, err, oauth.ErrTooManyPending)

	now = now.Add(11 * time.Minute)
	_, _, err = flow.BeginLogin(oauth2.Endpoint{}, "", "203.0.113.7", "")
	assert.NoError(t, err, "expired attempts make room")
}

func TestFlow_BeginLogin_DoesNotCrowdOutConnectAttempts(t *testing.T) {
	t.Parallel()

	flow := newFlow(t, newFakeForge(t), time.Now)

	fillLogins(t, flow)

	assert.NotEmpty(t, begin(t, flow).Get("state"))
}

// fillLogins leaves MaxPendingLogins attempts waiting, from as few addresses as
// can hold that many.
func fillLogins(t *testing.T, flow *oauth.Flow) {
	t.Helper()

	for i := range oauth.MaxPendingLogins {
		client := "198.51.100." + strconv.Itoa(i/oauth.MaxPendingLoginsPerClient)
		_, _, err := flow.BeginLogin(oauth2.Endpoint{}, "", client, "")
		require.NoError(t, err)
	}
}

func TestFlow_BeginLogin_OneClientCannotCrowdOutAnother(t *testing.T) {
	t.Parallel()

	forge := newFakeForge(t)
	flow := newFlow(t, forge, time.Now)
	state, browser := beginLogin(t, flow, forge)

	for range 2 * oauth.MaxPendingLogins {
		_, _, err := flow.BeginLogin(forgeEndpoint(forge), "", "203.0.113.7", "")
		require.NoError(t, err)
	}

	_, _, err := flow.CompleteLogin(t.Context(), state, browser, "the-code")
	assert.NoError(t, err)
}

func TestFlow_BeginLogin_PastAClientsBound_DropsItsOldestAttempt(t *testing.T) {
	t.Parallel()

	forge := newFakeForge(t)
	now := time.Now()
	flow := newFlow(t, forge, func() time.Time { return now })
	begin := func() (string, string) {
		now = now.Add(time.Second)

		return beginLogin(t, flow, forge)
	}
	oldest, oldestBrowser := begin()
	second, secondBrowser := begin()
	for range oauth.MaxPendingLoginsPerClient - 1 {
		begin()
	}

	_, _, err := flow.CompleteLogin(t.Context(), oldest, oldestBrowser, "the-code")
	require.ErrorIs(t, err, oauth.ErrInvalidState)

	_, _, err = flow.CompleteLogin(t.Context(), second, secondBrowser, "the-code")
	assert.NoError(t, err, "only the oldest made room")
}

func TestFlow_CheckIssuer(t *testing.T) {
	t.Parallel()

	for name, tt := range map[string]struct {
		iss  string
		want bool
	}{
		"none sent":                 {"", true},
		"the instance":              {"https://git.example.com", true},
		"the instance with a slash": {"https://git.example.com/", true},
		"another instance":          {"https://evil.example.com", false},
		"a prefix of the instance":  {"https://git.example.co", false},
	} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()

			forge := newFakeForge(t)
			flow := newFlow(t, forge, time.Now)
			state, _ := beginLogin(t, flow, forge)

			assert.Equal(t, tt.want, flow.CheckIssuer(state, tt.iss))
		})
	}
}

func TestFlow_CheckIssuer_OnAnAttemptWithNoInstance_AcceptsAnything(t *testing.T) {
	t.Parallel()

	forge := newFakeForge(t)
	flow := newFlow(t, forge, time.Now)
	raw, _, err := flow.BeginLogin(forgeEndpoint(forge), "", "198.51.100.1", "")
	require.NoError(t, err)
	u, err := url.Parse(raw)
	require.NoError(t, err)

	assert.True(t, flow.CheckIssuer(u.Query().Get("state"), "https://anything.example"))
}
