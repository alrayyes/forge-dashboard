package oauth_test

import (
	"net/http"
	"testing"
	"time"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
	"golang.org/x/oauth2"
)

func staleForgejoLink(t *testing.T, forge *fakeForgejo) *memoryTokens {
	t.Helper()

	return &memoryTokens{instance: forge.server.URL, token: &oauth2.Token{
		AccessToken: "access-old", RefreshToken: "refresh-revoked", Expiry: time.Now().Add(-time.Minute),
	}}
}

func TestForgejo_Bearer_ARefreshTheForgeRejectsMarksTheLinkAsNeedingANewSignIn(t *testing.T) {
	t.Parallel()

	forge := newFakeForgejo(t)
	store := staleForgejoLink(t, forge)
	bearer, ok := newForgejoConn(t, store).Bearer(t.Context(), forge.server.URL)
	require.True(t, ok)

	_, err := bearer()

	require.Error(t, err)
	assert.True(t, store.needsSignIn())
}

// Forgejo answers unauthorized_client, not invalid_grant, for a refresh token
// it has retired; a wrong client secret is invalid_client (#7159).
func TestForgejo_Bearer_ARefreshTokenForgejoHasRetiredMarksTheLink(t *testing.T) {
	t.Parallel()

	forge := newFakeForgejo(t)
	forge.refuse = func(w http.ResponseWriter) {
		w.Header().Set("Content-Type", "application/json")
		w.WriteHeader(http.StatusBadRequest)
		_, _ = w.Write([]byte(`{"error":"unauthorized_client","error_description":"token was already used"}`))
	}
	store := staleForgejoLink(t, forge)
	bearer, ok := newForgejoConn(t, store).Bearer(t.Context(), forge.server.URL)
	require.True(t, ok)

	_, err := bearer()

	require.Error(t, err)
	assert.True(t, store.needsSignIn())
}

func TestForgejo_Bearer_AForgeThatIsOnlyUnreachableOrBusyDoesNotMarkTheLink(t *testing.T) {
	t.Parallel()

	for name, status := range map[string]int{
		"a server error": http.StatusInternalServerError,
		"rate limited":   http.StatusTooManyRequests,
		"unavailable":    http.StatusServiceUnavailable,
	} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()

			forge := newFakeForgejo(t)
			forge.refuse = func(w http.ResponseWriter) { w.WriteHeader(status) }
			store := staleForgejoLink(t, forge)
			bearer, ok := newForgejoConn(t, store).Bearer(t.Context(), forge.server.URL)
			require.True(t, ok)

			_, err := bearer()

			require.Error(t, err)
			assert.False(t, store.needsSignIn())
		})
	}
}

func TestForgejo_Bearer_ATokenThatRefreshesLeavesTheLinkUnmarked(t *testing.T) {
	t.Parallel()

	forge := newFakeForgejo(t)
	store := &memoryTokens{instance: forge.server.URL, token: &oauth2.Token{
		AccessToken: "access-1", RefreshToken: "refresh-1", Expiry: time.Now().Add(-time.Minute),
	}}
	bearer, ok := newForgejoConn(t, store).Bearer(t.Context(), forge.server.URL)
	require.True(t, ok)

	_, err := bearer()

	require.NoError(t, err)
	assert.False(t, store.needsSignIn())
}

func TestGitHub_Bearer_ARefreshGitHubRejectsMarksTheLinkAsNeedingANewSignIn(t *testing.T) {
	t.Parallel()

	gh := newFakeGitHub(t)
	store := &ghTokens{instance: gh.server.URL, token: &oauth2.Token{
		AccessToken: "ghu-old", RefreshToken: "ghr-revoked", Expiry: time.Now().Add(-time.Minute),
	}}
	bearer, ok := newGitHubConn(t, gh, store).Bearer(t.Context())
	require.True(t, ok)

	_, err := bearer()

	require.Error(t, err)
	assert.True(t, store.needsSignIn())
}

func TestGitHub_Bearer_ARejectionAnsweredWithStatus200IsStillARejection(t *testing.T) {
	t.Parallel()

	gh := newFakeGitHub(t)
	gh.rejectWith200 = true
	store := &ghTokens{instance: gh.server.URL, token: &oauth2.Token{
		AccessToken: "ghu-old", RefreshToken: "ghr-revoked", Expiry: time.Now().Add(-time.Minute),
	}}
	bearer, ok := newGitHubConn(t, gh, store).Bearer(t.Context())
	require.True(t, ok)

	_, err := bearer()

	require.Error(t, err)
	assert.True(t, store.needsSignIn())
}

func TestGitHub_Bearer_AGitHubThatIsOnlyDownOrBusyDoesNotMarkTheLink(t *testing.T) {
	t.Parallel()

	tests := map[string]func(*fakeGitHub){
		"a server error": func(gh *fakeGitHub) { gh.refreshFail = 1 },
		"unreachable":    (*fakeGitHub).hangUp,
	}

	for name, breaks := range tests {
		t.Run(name, func(t *testing.T) {
			t.Parallel()

			gh := newFakeGitHub(t)
			store := &ghTokens{instance: gh.server.URL, token: &oauth2.Token{
				AccessToken: "ghu-old", RefreshToken: "ghr-revoked", Expiry: time.Now().Add(-time.Minute),
			}}
			bearer, ok := newGitHubConn(t, gh, store).Bearer(t.Context())
			require.True(t, ok)
			breaks(gh)

			_, err := bearer()

			require.Error(t, err)
			assert.False(t, store.needsSignIn())
		})
	}
}

// A refresh that was under way when the link was replaced or removed is about
// the old pair. If the forge then rejects it, that says nothing about the link
// that stands now.
func TestForgejo_Bearer_ARefreshRejectedAfterTheLinkWasReplacedDoesNotMarkTheNewLink(t *testing.T) {
	t.Parallel()

	conn, forge, store, release := forgejoMidRefresh(t)
	q := begun(t, conn, forge, forge.server.URL)
	_, _, err := finish(t.Context(), conn, store, q.Get("state"), goodCode)
	require.NoError(t, err)
	forge.mu.Lock()
	forge.valid = "someone-else"
	forge.mu.Unlock()

	// The waiting request moves to the new link (#7234).
	require.NoError(t, release())

	assert.False(t, store.needsSignIn())
}

func TestForgejo_Bearer_ARefreshRejectedAfterADisconnectDoesNotMarkAnything(t *testing.T) {
	t.Parallel()

	conn, forge, store, release := forgejoMidRefresh(t)
	require.NoError(t, conn.Disconnect(t.Context()))
	forge.mu.Lock()
	forge.valid = "someone-else"
	forge.mu.Unlock()

	require.Error(t, release())

	assert.False(t, store.needsSignIn())
}

func TestGitHub_Bearer_ARefreshRejectedAfterTheLinkWasReplacedDoesNotMarkTheNewLink(t *testing.T) {
	t.Parallel()

	gh := newFakeGitHub(t)
	store := &ghTokens{instance: gh.server.URL, token: expired("ghu-1", "ghr-1")}
	conn := newGitHubConn(t, gh, store)
	bearer, ok := conn.Bearer(t.Context())
	require.True(t, ok)
	gh.gate, gh.entered = make(chan struct{}), make(chan struct{})

	done := make(chan error, 1)
	go func() { _, err := bearer(); done <- err }()
	<-gh.entered

	q := ghBegin(t, conn, gh)
	_, err := conn.Finish(t.Context(), q.Get("state"), "good-code")
	require.NoError(t, err)
	gh.mu.Lock()
	gh.valid = "someone-else"
	gh.mu.Unlock()
	close(gh.gate)

	require.Error(t, <-done)
	assert.False(t, store.needsSignIn())
}

// A 401 invalid_client is the dashboard's own client secret being wrong, which
// a new sign-in by the owner can't fix by itself the way a dead link is fixed.
func TestForgejo_Bearer_AWrongClientSecretDoesNotMarkTheLink(t *testing.T) {
	t.Parallel()

	forge := newFakeForgejo(t)
	forge.refuse = func(w http.ResponseWriter) {
		w.Header().Set("Content-Type", "application/json")
		w.WriteHeader(http.StatusUnauthorized)
		_, _ = w.Write([]byte(`{"error":"invalid_client"}`))
	}
	store := staleForgejoLink(t, forge)
	bearer, ok := newForgejoConn(t, store).Bearer(t.Context(), forge.server.URL)
	require.True(t, ok)

	_, err := bearer()

	require.Error(t, err)
	assert.False(t, store.needsSignIn())
}
