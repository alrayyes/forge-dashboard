package oauth_test

import (
	"net/url"
	"sync"
	"testing"
	"time"

	"github.com/alrayyes/forge-dashboard/internal/oauth"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

func TestGitHub_Reconfigure_NewSignInsUseTheNewClient(t *testing.T) {
	t.Parallel()

	gh := newFakeGitHub(t)
	conn := newGitHubConn(t, gh, &ghTokens{})

	conn.Reconfigure("other-id", "other-secret")

	u, err := url.Parse(conn.Begin(oauth.ReturnSetup))
	require.NoError(t, err)
	assert.Equal(t, "other-id", u.Query().Get("client_id"))
	assert.True(t, conn.Configured())
}

func TestGitHub_Reconfigure_ABlankClientTurnsTheConnectionOff(t *testing.T) {
	t.Parallel()

	gh := newFakeGitHub(t)
	conn := newGitHubConn(t, gh, &ghTokens{})

	conn.Reconfigure("", "")

	assert.False(t, conn.Configured())
}

func TestGitHub_Reconfigure_ASignInStartedWithTheOldClientCannotFinish(t *testing.T) {
	t.Parallel()

	gh := newFakeGitHub(t)
	store := &ghTokens{}
	conn := newGitHubConn(t, gh, store)
	q := ghBegin(t, conn, gh)

	conn.Reconfigure("other-id", "other-secret")
	_, err := conn.Finish(t.Context(), q.Get("state"), "good-code")

	require.ErrorIs(t, err, oauth.ErrInvalidState)
	assert.Nil(t, store.current(), "nothing is stored for the old app")
}

func TestGitHub_Reconfigure_KeepsTheLinkAndActsAsTheNewClientFromThenOn(t *testing.T) {
	t.Parallel()

	gh := newFakeGitHub(t)
	conn, store := linkedGitHub(t, gh, time.Now().Add(time.Hour))

	conn.Reconfigure("gh-id", "rotated-secret")

	_, linked := conn.Bearer(t.Context())
	assert.True(t, linked, "the same app with a new secret keeps the sign-in")
	require.NoError(t, conn.Disconnect(t.Context()))
	calls := gh.grantCalls()
	require.Len(t, calls, 1)
	assert.Equal(t, "rotated-secret", calls[0].secret)
	assert.Nil(t, store.current())
}

// With no client there is nothing to renew the pair with: asking GitHub anyway
// could get it refused and the sign-in thrown away.
func TestGitHub_Bearer_WithNoClient_LeavesAStoredSignInAlone(t *testing.T) {
	t.Parallel()

	gh := newFakeGitHub(t)
	conn, store := linkedGitHub(t, gh, time.Now().Add(-time.Hour))
	before := store.current()

	conn.Reconfigure("", "")
	bearer, linked := conn.Bearer(t.Context())

	assert.False(t, linked)
	assert.Nil(t, bearer)
	assert.Equal(t, before, store.current(), "the sign-in waits for the App to be entered again")
}

// Begin racing Reconfigure: whatever interleaving happens, no sign-in made with
// the old client can finish once Reconfigure has returned.
func TestGitHub_Reconfigure_RacingBeginsLeaveNoOldClientSignInAlive(t *testing.T) {
	t.Parallel()

	gh := newFakeGitHub(t)
	conn := newGitHubConn(t, gh, &ghTokens{})

	var (
		mu    sync.Mutex
		seen  []begunSignIn
		wg    sync.WaitGroup
		stop  = make(chan struct{})
		ready = make(chan struct{}, 4)
	)

	for range 4 {
		wg.Go(func() {
			ready <- struct{}{}
			for {
				select {
				case <-stop:
					return
				default:
				}

				u, err := url.Parse(conn.Begin(oauth.ReturnSetup))
				if err != nil {
					return
				}

				mu.Lock()
				seen = append(seen, begunSignIn{u.Query().Get("state"), u.Query().Get("client_id")})
				mu.Unlock()
			}
		})
	}

	for range 4 {
		<-ready
	}

	// Some begin with the old client before it changes.
	require.Eventually(t, func() bool {
		mu.Lock()
		defer mu.Unlock()

		return len(seen) >= 8
	}, 5*time.Second, time.Millisecond)

	conn.Reconfigure("other-id", "other-secret")
	close(stop)
	wg.Wait()

	oldClient := finishOldClientSignIns(t, conn, seen)

	assert.Positive(t, oldClient)
}

type begunSignIn struct{ state, client string }

// finishOldClientSignIns tries each sign-in begun with the old client and
// returns how many there were; none may finish.
func finishOldClientSignIns(t *testing.T, conn *oauth.GitHub, seen []begunSignIn) int {
	t.Helper()

	var n int

	for _, b := range seen {
		if b.client == "other-id" {
			continue
		}

		n++
		_, err := conn.Finish(t.Context(), b.state, "good-code")
		require.ErrorIs(t, err, oauth.ErrInvalidState, "a sign-in made with the old client")
	}

	return n
}
