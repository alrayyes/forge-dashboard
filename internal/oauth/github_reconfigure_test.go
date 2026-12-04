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

// Begin racing Reconfigure: whatever interleaving happens, no sign-in made with
// the old client can finish once Reconfigure has returned.
func TestGitHub_Reconfigure_RacingBeginsLeaveNoOldClientSignInAlive(t *testing.T) {
	t.Parallel()

	gh := newFakeGitHub(t)
	conn := newGitHubConn(t, gh, &ghTokens{})

	type begun struct{ state, client string }

	var (
		mu    sync.Mutex
		seen  []begun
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
				seen = append(seen, begun{u.Query().Get("state"), u.Query().Get("client_id")})
				mu.Unlock()
			}
		})
	}

	for range 4 {
		<-ready
	}

	conn.Reconfigure("other-id", "other-secret")
	close(stop)
	wg.Wait()

	oldClient := 0

	for _, b := range seen {
		if b.client == "other-id" {
			continue
		}

		oldClient++
		_, err := conn.Finish(t.Context(), b.state, "good-code")
		require.ErrorIs(t, err, oauth.ErrInvalidState, "a sign-in made with the old client")
	}

	assert.Positive(t, oldClient)
}
