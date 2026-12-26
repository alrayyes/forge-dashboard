package oauth_test

import (
	"context"
	"errors"
	"net/url"
	"sync/atomic"
	"testing"
	"time"

	"github.com/alrayyes/forge-dashboard/internal/oauth"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
	"golang.org/x/oauth2"
)

var errDiskFull = errors.New("disk full")

// publicState starts a public-client sign-in and returns its state.
func publicState(t *testing.T, conn *oauth.Forgejo, forge *fakeForgejo, clientID string) string {
	t.Helper()

	raw, err := conn.BeginPublic(t.Context(), forge.server.URL, clientID, oauth.ReturnSetup, false)
	require.NoError(t, err)
	u, err := url.Parse(raw)
	require.NoError(t, err)
	forge.setChallenge(u.Query().Get("code_challenge"))

	return u.Query().Get("state")
}

// flakyForgejoTokens and flakyGitHubTokens fail the next save once told to.
type flakyForgejoTokens struct {
	*memoryTokens
	failNext atomic.Bool
}

func (f *flakyForgejoTokens) SaveOAuthToken(ctx context.Context, forge, instance string, t *oauth2.Token) error {
	if f.failNext.CompareAndSwap(true, false) {
		return errDiskFull
	}

	return f.memoryTokens.SaveOAuthToken(ctx, forge, instance, t)
}

func (f *flakyForgejoTokens) SaveOAuthAccount(ctx context.Context, forge, instance string, id int64, avatar string, t *oauth2.Token) error {
	if f.failNext.CompareAndSwap(true, false) {
		return errDiskFull
	}

	return f.memoryTokens.SaveOAuthAccount(ctx, forge, instance, id, avatar, t)
}

type flakyGitHubTokens struct {
	*ghTokens
	failNext atomic.Bool
}

func (f *flakyGitHubTokens) SaveOAuthToken(ctx context.Context, forge, instance string, t *oauth2.Token) error {
	if f.failNext.CompareAndSwap(true, false) {
		return errDiskFull
	}

	return f.ghTokens.SaveOAuthToken(ctx, forge, instance, t)
}

func expired(access, refresh string) *oauth2.Token {
	return &oauth2.Token{AccessToken: access, RefreshToken: refresh, Expiry: time.Now().Add(-time.Minute)}
}

// forgejoMidRefresh is a linked connection whose refresh of the old pair is
// held at the forge. release lets it finish and returns how it went.
func forgejoMidRefresh(t *testing.T) (conn *oauth.Forgejo, forge *fakeForgejo, store *flakyForgejoTokens, release func() error) {
	t.Helper()

	forge = newFakeForgejo(t)
	store = &flakyForgejoTokens{memoryTokens: &memoryTokens{instance: forge.server.URL, token: expired("access-1", "refresh-1")}}
	conn = oauth.NewForgejo(t.Context(), testRedirect, store)
	bearer, ok := conn.Bearer(t.Context(), forge.server.URL)
	require.True(t, ok)
	forge.gate, forge.entered = make(chan struct{}), make(chan struct{})

	done := make(chan error, 1)
	go func() { _, err := bearer(); done <- err }()
	<-forge.entered

	return conn, forge, store, func() error {
		close(forge.gate)

		return <-done
	}
}

func TestForgejo_FinishWith_AFailedSignInKeepsARefreshOfTheOldPairThatWasUnderWay(t *testing.T) {
	t.Parallel()

	conn, forge, store, release := forgejoMidRefresh(t)
	q := begun(t, conn, forge, forge.server.URL)
	store.failNext.Store(true)

	_, _, err := finish(t.Context(), conn, store, q.Get("state"), goodCode)
	require.ErrorIs(t, err, errDiskFull)

	require.NoError(t, release())
	assert.Equal(t, "refresh-2", store.current().RefreshToken, "the rotated pair is the only one that still works")
}

func TestForgejo_FinishWith_ASlowRefreshCannotOverwriteTheNewLink(t *testing.T) {
	t.Parallel()

	conn, forge, store, release := forgejoMidRefresh(t)
	q := begun(t, conn, forge, forge.server.URL)

	_, _, err := finish(t.Context(), conn, store, q.Get("state"), goodCode)
	require.NoError(t, err)

	// The waiting request moves to the new link (#7234).
	require.NoError(t, release())
	assert.Equal(t, "access-1", store.current().AccessToken, "the pair from the new sign-in stands")
}

func TestGitHub_Finish_AFailedSignInKeepsARefreshOfTheOldPairThatWasUnderWay(t *testing.T) {
	t.Parallel()

	gh := newFakeGitHub(t)
	store := &flakyGitHubTokens{ghTokens: &ghTokens{instance: gh.server.URL, token: expired("ghu-1", "ghr-1")}}
	conn := oauth.NewGitHubAt(t.Context(), "gh-id", "gh-secret", ghRedirect, store, gh.urls())
	bearer, ok := conn.Bearer(t.Context())
	require.True(t, ok)
	gh.gate, gh.entered = make(chan struct{}), make(chan struct{})

	done := make(chan error, 1)
	go func() { _, err := bearer(); done <- err }()
	<-gh.entered

	q := ghBegin(t, conn, gh)
	store.failNext.Store(true)
	_, err := conn.Finish(t.Context(), q.Get("state"), "good-code")
	require.ErrorIs(t, err, errDiskFull)
	close(gh.gate)

	require.NoError(t, <-done)
	assert.NotEqual(t, "ghr-1", store.current().RefreshToken, "the rotated pair is the only one that still works")
}

func TestForgejo_FinishWith_HandsTheWholeLinkToItsSaver(t *testing.T) {
	t.Parallel()

	forge, store, clients := newFakeForgejo(t), &memoryTokens{}, &memoryClients{}
	forge.publicClient = "owner-client"
	conn := oauth.NewForgejo(t.Context(), testRedirect, store)
	conn.UseClientStore(clients)
	state := publicState(t, conn, forge, "owner-client")

	var got oauth.Link
	_, _, err := conn.FinishWith(t.Context(), state, goodCode, func(_ context.Context, link oauth.Link) error {
		got = link

		return nil
	})
	require.NoError(t, err)

	t.Run("instance", func(t *testing.T) {
		assert.Equal(t, forge.server.URL, got.Instance)
	})
	t.Run("account", func(t *testing.T) {
		assert.Equal(t, "alice", got.Account)
	})
	t.Run("client id", func(t *testing.T) {
		assert.Equal(t, "owner-client", got.ClientID)
	})
	t.Run("token", func(t *testing.T) {
		assert.Equal(t, "access-1", got.Token.AccessToken)
	})
	t.Run("the saver is the only writer", func(t *testing.T) {
		assert.Nil(t, store.current())
		assert.Empty(t, clients.current())
	})
}

func TestForgejo_LinkedClientID(t *testing.T) {
	t.Parallel()

	const instance = "https://forge.example.com"
	linked := &memoryTokens{instance: instance, token: expired("a", "r")}

	for name, tt := range map[string]struct {
		store *memoryTokens
		asked string
		want  string
	}{
		"the linked instance": {linked, instance, "owners-client"},
		"a trailing slash":    {linked, instance + "/", "owners-client"},
		"another instance":    {linked, "https://other.example.com", ""},
		"nothing linked":      {&memoryTokens{}, instance, ""},
	} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()

			conn := oauth.NewForgejo(t.Context(), testRedirect, tt.store)
			conn.UseClientStore(&memoryClients{id: "owners-client"})

			got, err := conn.LinkedClientID(t.Context(), tt.asked)

			require.NoError(t, err)
			assert.Equal(t, tt.want, got)
		})
	}
}

func (f *flakyGitHubTokens) SaveOAuthAccount(ctx context.Context, forge, instance string, id int64, avatar string, t *oauth2.Token) error {
	if f.failNext.CompareAndSwap(true, false) {
		return errDiskFull
	}

	return f.ghTokens.SaveOAuthAccount(ctx, forge, instance, id, avatar, t)
}
