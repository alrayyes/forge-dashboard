package oauth_test

import (
	"sync"
	"sync/atomic"
	"testing"
	"time"

	"github.com/alrayyes/forge-dashboard/internal/oauth"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
	"golang.org/x/oauth2"
)

func linkedConn(t *testing.T, gh *fakeGitHub) *fakeClockConn {
	t.Helper()

	store := &ghTokens{instance: gh.server.URL, token: &oauth2.Token{
		AccessToken: "ghu-1", RefreshToken: "ghr-1", Expiry: time.Now().Add(time.Hour),
	}}
	c := &fakeClockConn{now: time.Now()}
	c.GitHub = newGitHubConn(t, gh, store)
	c.SetClock(func() time.Time {
		c.mu.Lock()
		defer c.mu.Unlock()

		return c.now
	})

	return c
}

type fakeClockConn struct {
	*oauth.GitHub
	mu  sync.Mutex
	now time.Time
}

func (c *fakeClockConn) advance(d time.Duration) {
	c.mu.Lock()
	c.now = c.now.Add(d)
	c.mu.Unlock()
}

func (f *fakeGitHub) userCount() int {
	f.mu.Lock()
	defer f.mu.Unlock()

	return f.userCalls
}

func TestGitHub_Login_AFailedLookupIsNotRepeatedWithinTheWindow(t *testing.T) {
	t.Parallel()

	gh := newFakeGitHub(t)
	gh.userFails = true
	conn := linkedConn(t, gh)

	assert.Empty(t, conn.Login(t.Context()))
	assert.Empty(t, conn.Login(t.Context()))
	conn.advance(time.Second)
	assert.Empty(t, conn.Login(t.Context()))

	assert.Equal(t, 1, gh.userCount())
}

func TestGitHub_Login_AFailedLookupIsTriedAgainOnceTheWindowHasPassedAndRecovers(t *testing.T) {
	t.Parallel()

	gh := newFakeGitHub(t)
	gh.userFails = true
	conn := linkedConn(t, gh)
	require.Empty(t, conn.Login(t.Context()))

	gh.mu.Lock()
	gh.userFails = false
	gh.mu.Unlock()
	conn.advance(time.Hour)

	assert.Equal(t, "octocat", conn.Login(t.Context()))
	assert.Equal(t, "octocat", conn.Login(t.Context()))
	assert.Equal(t, 2, gh.userCount(), "a found login is remembered for good, a failure only for a while")
}

func TestGitHub_Login_ConcurrentCallsWithNothingCachedShareOneLookup(t *testing.T) {
	t.Parallel()

	gh := newFakeGitHub(t)
	gh.userGate, gh.userEntered = make(chan struct{}), make(chan struct{})
	conn := linkedConn(t, gh)

	var wg sync.WaitGroup
	var wrong atomic.Int32
	for range 5 {
		wg.Go(func() {
			if conn.Login(t.Context()) != "octocat" {
				wrong.Add(1)
			}
		})
	}
	<-gh.userEntered
	time.Sleep(100 * time.Millisecond)
	close(gh.userGate)
	wg.Wait()

	assert.Zero(t, wrong.Load())
	assert.Equal(t, 1, gh.userCount())
}
