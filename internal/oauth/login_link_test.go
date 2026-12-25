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

// linkedID is the account fakeForgejo answers GET /api/v1/user with.
const linkedID = 2002

// signingIn is a connection linked to the fake's own account, on a forge that
// retires the earlier refresh token at every code exchange.
func signingIn(t *testing.T, token *oauth2.Token) (*oauth.Forgejo, *fakeForgejo, *memoryTokens) {
	t.Helper()

	forge := newFakeForgejo(t)
	forge.retireOnExchange = true
	store := &memoryTokens{instance: forge.server.URL, accountID: linkedID, token: token}

	return newForgejoConn(t, store), forge, store
}

// linkedPair is the pair a link holds before the sign-in, still valid.
func linkedPair() *oauth2.Token {
	return &oauth2.Token{AccessToken: "access-1", RefreshToken: "refresh-1", Expiry: time.Now().Add(time.Hour)}
}

// loginState starts a sign-in on the fake and returns what finishes it.
func loginState(t *testing.T, conn *oauth.Forgejo, forge *fakeForgejo) (state, browser string) {
	t.Helper()

	raw, browser, err := conn.BeginLogin(t.Context(), forge.server.URL, "198.51.100.1", "")
	require.NoError(t, err)
	u, err := url.Parse(raw)
	require.NoError(t, err)
	forge.setChallenge(u.Query().Get("code_challenge"))

	return u.Query().Get("state"), browser
}

func signIn(t *testing.T, conn *oauth.Forgejo, forge *fakeForgejo) {
	t.Helper()

	state, browser := loginState(t, conn, forge)
	_, err := conn.FinishLogin(t.Context(), state, browser, goodCode)
	require.NoError(t, err)
}

func TestForgejo_FinishLogin_StoresTheNewPairOfTheLinkedAccount(t *testing.T) {
	t.Parallel()

	conn, forge, store := signingIn(t, linkedPair())

	signIn(t, conn, forge)

	assert.Equal(t, "refresh-grant-1", store.current().RefreshToken)
}

func TestForgejo_FinishLogin_ClearsAFlaggedLink(t *testing.T) {
	t.Parallel()

	conn, forge, store := signingIn(t, expired("access-1", "refresh-1"))
	require.NoError(t, store.MarkOAuthNeedsSignIn(t.Context(), "forgejo"))

	signIn(t, conn, forge)

	assert.False(t, store.needsSignIn())
}

func TestForgejo_FinishLogin_LeavesALinkItDoesNotMatch(t *testing.T) {
	t.Parallel()

	for name, change := range map[string]func(*memoryTokens){
		"another account":            func(s *memoryTokens) { s.accountID = 7 },
		"a link with no account id":  func(s *memoryTokens) { s.accountID = 0 },
		"a link on another instance": func(s *memoryTokens) { s.instance = "https://other.example.com" },
	} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()

			conn, forge, store := signingIn(t, linkedPair())
			state, browser := loginState(t, conn, forge)
			change(store)
			require.NoError(t, store.MarkOAuthNeedsSignIn(t.Context(), "forgejo"))

			_, err := conn.FinishLogin(t.Context(), state, browser, goodCode)

			require.NoError(t, err)
			assert.Equal(t, "refresh-1", store.current().RefreshToken)
			assert.True(t, store.needsSignIn())
		})
	}
}

func TestForgejo_FinishLogin_WithNoLinkMakesNone(t *testing.T) {
	t.Parallel()

	conn, forge, store := signingIn(t, linkedPair())
	state, browser := loginState(t, conn, forge)
	require.NoError(t, store.DeleteOAuthToken(t.Context(), "forgejo"))

	_, err := conn.FinishLogin(t.Context(), state, browser, goodCode)

	require.NoError(t, err)
	assert.Nil(t, store.current())
}

func TestForgejo_FinishLogin_LeavesALinkMadeWithAnotherClient(t *testing.T) {
	t.Parallel()

	conn, forge, store := signingIn(t, linkedPair())
	state, browser := loginState(t, conn, forge)
	// Linked again with a public client while the sign-in was at the forge.
	conn.UseClientStore(&memoryClients{id: "owner-client"})

	_, err := conn.FinishLogin(t.Context(), state, browser, goodCode)

	require.NoError(t, err)
	assert.Equal(t, "refresh-1", store.current().RefreshToken)
}

func TestForgejo_FinishLogin_APublicClientLinkTakesThePair(t *testing.T) {
	t.Parallel()

	forge := newFakeForgejo(t)
	forge.retireOnExchange, forge.publicClient = true, "owner-client"
	store := &memoryTokens{instance: forge.server.URL, accountID: linkedID, token: linkedPair()}
	conn := oauth.NewForgejo(t.Context(), testRedirect, store)
	conn.UseClientStore(&memoryClients{id: "owner-client"})

	signIn(t, conn, forge)

	assert.Equal(t, "refresh-grant-1", store.current().RefreshToken)
}

func TestForgejo_FinishLogin_ADisconnectDuringTheSignInStoresNothing(t *testing.T) {
	t.Parallel()

	conn, forge, store := signingIn(t, linkedPair())
	state, browser := loginState(t, conn, forge)
	forge.userGate, forge.userEntered = make(chan struct{}), make(chan struct{})

	done := make(chan error, 1)
	go func() {
		_, err := conn.FinishLogin(t.Context(), state, browser, goodCode)
		done <- err
	}()
	<-forge.userEntered
	require.NoError(t, conn.Disconnect(t.Context()))
	close(forge.userGate)

	require.NoError(t, <-done)
	assert.Nil(t, store.current())
}

func TestForgejo_FinishLogin_ABearerHandedOutBeforeUsesTheNewPair(t *testing.T) {
	t.Parallel()

	conn, forge, _ := signingIn(t, linkedPair())
	bearer, ok := conn.Bearer(t.Context(), forge.server.URL)
	require.True(t, ok)

	signIn(t, conn, forge)

	got, err := bearer()
	require.NoError(t, err)
	assert.Equal(t, "access-grant-1", got)
}

func TestForgejo_FinishLogin_ARefreshUnderWayCannotSpoilTheNewPair(t *testing.T) {
	t.Parallel()

	conn, forge, store := signingIn(t, expired("access-1", "refresh-1"))
	bearer, ok := conn.Bearer(t.Context(), forge.server.URL)
	require.True(t, ok)
	forge.gate, forge.entered = make(chan struct{}), make(chan struct{})

	type answer struct {
		token string
		err   error
	}

	done := make(chan answer, 1)
	go func() {
		token, err := bearer()
		done <- answer{token, err}
	}()
	<-forge.entered

	signIn(t, conn, forge)
	close(forge.gate)

	got := <-done
	require.NoError(t, got.err)
	assert.Equal(t, "access-grant-1", got.token)
	assert.Equal(t, "refresh-grant-1", store.current().RefreshToken)
	assert.False(t, store.needsSignIn())
}
