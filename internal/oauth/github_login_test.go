package oauth_test

import (
	"context"
	"errors"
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

var errAsk = errors.New("github down")

// asker is a scripted login lookup: each call gets the next step, and counts.
type asker struct {
	calls atomic.Int32
	steps []func(ctx context.Context) (string, error)
	enter chan int
}

func newAsker(steps ...func(ctx context.Context) (string, error)) *asker {
	return &asker{steps: steps, enter: make(chan int, 16)}
}

func (a *asker) ask(ctx context.Context) (string, error) {
	n := int(a.calls.Add(1))
	a.enter <- n

	return a.steps[min(n, len(a.steps))-1](ctx)
}

func fails(context.Context) (string, error) { return "", errAsk }

func answers(login string) func(context.Context) (string, error) {
	return func(context.Context) (string, error) { return login, nil }
}

func blocksUntil(gate chan struct{}, then func(context.Context) (string, error)) func(context.Context) (string, error) {
	return func(ctx context.Context) (string, error) {
		select {
		case <-gate:
		case <-ctx.Done():
			return "", ctx.Err()
		}

		return then(ctx)
	}
}

func scripted(t *testing.T, a *asker) *fakeClockConn {
	t.Helper()

	conn := linkedConn(t, newFakeGitHub(t))
	conn.SetAccount(a.ask)

	return conn
}

func TestGitHub_Login_ALookupThatRanOutOfTimeIsRemembered(t *testing.T) {
	t.Parallel()

	gh := newFakeGitHub(t)
	gh.userGate, gh.userEntered = make(chan struct{}), make(chan struct{})
	t.Cleanup(func() { close(gh.userGate) })
	conn := linkedConn(t, gh)

	ctx, cancel := context.WithTimeout(t.Context(), 100*time.Millisecond)
	defer cancel()

	assert.Empty(t, conn.Login(ctx))
	assert.Empty(t, conn.Login(t.Context()))

	assert.Equal(t, 1, gh.userCount(), "a hanging GitHub is asked once per window")
}

func TestGitHub_Login_ALookupItsCallerCancelledIsNotRemembered(t *testing.T) {
	t.Parallel()

	a := newAsker(blocksUntil(nil, fails), answers("octocat"))
	conn := scripted(t, a)
	ctx, cancel := context.WithCancel(t.Context())
	cancel()

	assert.Empty(t, conn.Login(ctx))
	assert.Equal(t, "octocat", conn.Login(t.Context()))
	assert.EqualValues(t, 2, a.calls.Load())
}

func TestGitHub_Login_APanicInTheLookupDoesNotLeaveLaterCallersWaiting(t *testing.T) {
	t.Parallel()

	a := newAsker(func(context.Context) (string, error) { panic("boom") }, answers("octocat"))
	conn := scripted(t, a)

	assert.Panics(t, func() { conn.Login(t.Context()) })

	got := make(chan string, 1)
	go func() { got <- conn.Login(t.Context()) }()
	select {
	case login := <-got:
		assert.Empty(t, login, "the aborted lookup counts as a failure for the window")
	case <-time.After(5 * time.Second):
		require.Fail(t, "a later caller hung on the lookup that panicked")
	}

	conn.advance(time.Hour)
	assert.Equal(t, "octocat", conn.Login(t.Context()))
}

func TestGitHub_Login_AFollowerOfACancelledLookupAsksAgain(t *testing.T) {
	t.Parallel()

	a := newAsker(blocksUntil(nil, fails), answers("octocat"))
	conn := scripted(t, a)
	leaderCtx, cancel := context.WithCancel(t.Context())

	go conn.Login(leaderCtx)
	<-a.enter

	got := make(chan string, 1)
	go func() { got <- conn.Login(t.Context()) }()
	time.Sleep(100 * time.Millisecond)
	cancel()

	assert.Equal(t, "octocat", <-got)
}

func TestGitHub_Login_AFollowerWhoseContextEndsStopsWaiting(t *testing.T) {
	t.Parallel()

	gate := make(chan struct{})
	a := newAsker(blocksUntil(gate, answers("octocat")))
	conn := scripted(t, a)

	leader := make(chan string, 1)
	go func() { leader <- conn.Login(t.Context()) }()
	<-a.enter

	ctx, cancel := context.WithTimeout(t.Context(), 50*time.Millisecond)
	defer cancel()

	assert.Empty(t, conn.Login(ctx))
	close(gate)
	assert.Equal(t, "octocat", <-leader)
	assert.EqualValues(t, 1, a.calls.Load())
}

func TestGitHub_Login_AFailureLastsExactlyTheWindow(t *testing.T) {
	t.Parallel()

	a := newAsker(fails, answers("octocat"))
	conn := scripted(t, a)
	require.Empty(t, conn.Login(t.Context()))

	conn.advance(15*time.Second - time.Nanosecond)
	assert.Empty(t, conn.Login(t.Context()))
	assert.EqualValues(t, 1, a.calls.Load())

	conn.advance(time.Nanosecond)
	assert.Equal(t, "octocat", conn.Login(t.Context()))
}

func TestGitHub_Login_AFailureFromBeforeADisconnectIsNotServed(t *testing.T) {
	t.Parallel()

	a := newAsker(fails, answers("octocat"))
	conn := scripted(t, a)
	require.Empty(t, conn.Login(t.Context()))

	require.NoError(t, conn.Disconnect(t.Context()))

	assert.Equal(t, "octocat", conn.Login(t.Context()))
}

func TestGitHub_Login_AnAnswerThatArrivesAfterADisconnectIsNotKept(t *testing.T) {
	t.Parallel()

	gate := make(chan struct{})
	a := newAsker(blocksUntil(gate, answers("old")), answers("new"))
	conn := scripted(t, a)

	got := make(chan string, 1)
	go func() { got <- conn.Login(t.Context()) }()
	<-a.enter
	require.NoError(t, conn.Disconnect(t.Context()))
	close(gate)

	assert.Equal(t, "new", <-got)
	assert.Equal(t, "new", conn.Login(t.Context()))
}

func TestGitHub_Login_AnOldLinksFailureDoesNotReplaceANewerOne(t *testing.T) {
	t.Parallel()

	gate := make(chan struct{})
	a := newAsker(blocksUntil(gate, fails), fails, answers("octocat"))
	conn := scripted(t, a)

	old := make(chan string, 1)
	go func() { old <- conn.Login(t.Context()) }()
	<-a.enter
	require.NoError(t, conn.Disconnect(t.Context()))
	require.Empty(t, conn.Login(t.Context()))
	<-a.enter

	close(gate)
	<-old

	assert.Empty(t, conn.Login(t.Context()), "the new link's failure still stands")
	assert.EqualValues(t, 2, a.calls.Load())
}

func TestKnownLogin_NeverWaitsForGitHub(t *testing.T) {
	t.Parallel()

	release := make(chan struct{})
	var asked atomic.Int32
	conn := linkedConn(t, newFakeGitHub(t))
	conn.SetAccount(func(context.Context) (string, error) {
		asked.Add(1)
		<-release

		return "octocat", nil
	})

	assert.Empty(t, conn.KnownLogin(), "no answer yet")
	assert.Empty(t, conn.KnownLogin(), "still no answer")
	close(release)

	require.Eventually(t, func() bool { return conn.KnownLogin() == "octocat" }, time.Second, time.Millisecond)
	assert.Equal(t, int32(1), asked.Load())
}
