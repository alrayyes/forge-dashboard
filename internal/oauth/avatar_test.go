package oauth_test

import (
	"sync/atomic"
	"testing"
	"time"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
	"golang.org/x/oauth2"
)

func live(access, refresh string) *oauth2.Token {
	return &oauth2.Token{AccessToken: access, RefreshToken: refresh, Expiry: time.Now().Add(time.Hour)}
}

func TestGitHub_Finish_RecordsTheAvatarWithTheLink(t *testing.T) {
	t.Parallel()

	gh := newFakeGitHub(t)
	store := &ghTokens{}
	conn := newGitHubConn(t, gh, store)
	q := ghBegin(t, conn, gh)

	_, err := conn.Finish(t.Context(), q.Get("state"), "good-code")

	require.NoError(t, err)
	assert.Equal(t, ghAvatar, store.recordedAvatar())
}

func TestGitHub_Bearer_ARefreshFillsTheAvatarOfALinkWithOnlyItsId(t *testing.T) {
	t.Parallel()

	gh := newFakeGitHub(t)
	store := &ghTokens{instance: gh.server.URL, token: expired("ghu-1", "ghr-1"), accountID: 1001}
	bearer, ok := newGitHubConn(t, gh, store).Bearer(t.Context())
	require.True(t, ok)

	_, err := bearer()

	require.NoError(t, err)
	assert.Equal(t, ghAvatar, store.recordedAvatar())
}

func TestGitHub_FillAccount_FillsTheAvatarWithoutARefresh(t *testing.T) {
	t.Parallel()

	gh := newFakeGitHub(t)
	store := &ghTokens{instance: gh.server.URL, token: live("ghu-1", "ghr-1"), accountID: 1001}

	newGitHubConn(t, gh, store).FillAccount()

	require.Eventually(t, func() bool { return store.recordedAvatar() == ghAvatar }, 5*time.Second, 5*time.Millisecond)
}

func TestGitHub_FillAccount_AsksAgainOnlyAfterAWhile(t *testing.T) {
	t.Parallel()

	gh := newFakeGitHub(t)
	gh.userFails = true
	store := &ghTokens{instance: gh.server.URL, token: live("ghu-1", "ghr-1"), accountID: 1001}
	conn := newGitHubConn(t, gh, store)
	var clock atomicClock
	conn.SetClock(clock.now)

	conn.FillAccount()
	require.Eventually(t, func() bool { return gh.userAsked() == 1 }, 5*time.Second, 5*time.Millisecond)
	gh.letUserAnswer()

	conn.FillAccount()
	assert.Never(t, func() bool { return gh.userAsked() > 1 }, 100*time.Millisecond, 10*time.Millisecond)

	clock.advance(time.Hour)
	require.Eventually(t, func() bool {
		conn.FillAccount()

		return store.recordedAvatar() == ghAvatar
	}, 5*time.Second, 5*time.Millisecond)
}

func TestForgejo_FinishWith_RecordsTheAvatarWithTheLink(t *testing.T) {
	t.Parallel()

	forge, store := newFakeForgejo(t), &memoryTokens{}

	connected(t, newForgejoConn(t, store), store, forge)

	assert.Equal(t, fjAvatar, store.recordedAvatar())
}

func TestForgejo_FillAccount_FillsTheAvatarWithoutARefresh(t *testing.T) {
	t.Parallel()

	forge := newFakeForgejo(t)
	store := &memoryTokens{instance: forge.server.URL, token: live("access-1", "refresh-1"), accountID: 2002}

	newForgejoConn(t, store).FillAccount()

	require.Eventually(t, func() bool { return store.recordedAvatar() == fjAvatar }, 5*time.Second, 5*time.Millisecond)
}

func TestForgejo_FillAccount_AsksAgainOnlyAfterAWhile(t *testing.T) {
	t.Parallel()

	forge := newFakeForgejo(t)
	forge.userFails = true
	store := &memoryTokens{instance: forge.server.URL, token: live("access-1", "refresh-1"), accountID: 2002}
	conn := newForgejoConn(t, store)
	var clock atomicClock
	conn.SetClock(clock.now)

	conn.FillAccount()
	require.Eventually(t, func() bool { return forge.userAsked() == 1 }, 5*time.Second, 5*time.Millisecond)
	forge.letUserAnswer()

	conn.FillAccount()
	assert.Never(t, func() bool { return forge.userAsked() > 1 }, 100*time.Millisecond, 10*time.Millisecond)

	clock.advance(time.Hour)
	require.Eventually(t, func() bool {
		conn.FillAccount()

		return store.recordedAvatar() == fjAvatar
	}, 5*time.Second, 5*time.Millisecond)
}

// atomicClock is a clock a test moves by hand.
type atomicClock struct{ offset atomic.Int64 }

func (c *atomicClock) now() time.Time { return time.Now().Add(time.Duration(c.offset.Load())) }

func (c *atomicClock) advance(d time.Duration) { c.offset.Add(int64(d)) }

func (f *fakeGitHub) userAsked() int {
	f.mu.Lock()
	defer f.mu.Unlock()

	return f.userCalls
}

func (f *fakeGitHub) letUserAnswer() {
	f.mu.Lock()
	defer f.mu.Unlock()

	f.userFails = false
}

func (f *fakeForgejo) userAsked() int {
	f.mu.Lock()
	defer f.mu.Unlock()

	return f.userCalls
}

func (f *fakeForgejo) letUserAnswer() {
	f.mu.Lock()
	defer f.mu.Unlock()

	f.userFails = false
}
