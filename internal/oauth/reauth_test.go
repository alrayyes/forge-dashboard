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
			forge.refuseWith = status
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
