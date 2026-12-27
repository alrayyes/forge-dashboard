package settings_test

import (
	"testing"
	"time"

	"github.com/alrayyes/forge-dashboard/internal/dashboard"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

func TestStore_SaveAccessTokens_ReplacesWhatIsRememberedOfOneOrganization(t *testing.T) {
	t.Parallel()
	store := newTestStore(t)
	at := time.Date(2026, time.March, 13, 9, 0, 0, 0, time.UTC)
	mine := dashboard.AccessToken{Org: "demo-org", ID: 1, Name: "release-bot", Owner: "demo-user", ExpiresAt: at}
	other := dashboard.AccessToken{Org: "other-org", ID: 2, Name: "nightly", Owner: "demo-user", ExpiresAt: at}
	require.NoError(t, store.SaveAccessTokens(t.Context(), "demo-org", []dashboard.AccessToken{mine}))
	require.NoError(t, store.SaveAccessTokens(t.Context(), "other-org", []dashboard.AccessToken{other}))

	got, err := store.AccessTokens(t.Context(), "demo-org")
	require.NoError(t, err)
	assert.Equal(t, []dashboard.AccessToken{mine}, got)

	require.NoError(t, store.SaveAccessTokens(t.Context(), "demo-org", nil))

	got, err = store.AccessTokens(t.Context(), "demo-org")
	require.NoError(t, err)
	assert.Empty(t, got)
	got, err = store.AccessTokens(t.Context(), "other-org")
	require.NoError(t, err)
	assert.Equal(t, []dashboard.AccessToken{other}, got)
}

func TestStore_ClaimAccessTokenNotice_IsNewOncePerTokenAndExpiry(t *testing.T) {
	t.Parallel()
	store := newTestStore(t)

	for _, tc := range []struct {
		org, id string
		fresh   bool
	}{
		{"demo-org", "1:2026-03-13", true},
		{"demo-org", "1:2026-03-13", false},
		{"demo-org", "1:2026-06-13", true},
		{"other-org", "1:2026-03-13", true},
	} {
		fresh, err := store.ClaimAccessTokenNotice(t.Context(), tc.org, tc.id)

		require.NoError(t, err)
		assert.Equal(t, tc.fresh, fresh, "%s %s", tc.org, tc.id)
	}
}

func TestStore_DisconnectForge_GitHubWithNoInstallation_ForgetsTheAccessTokens(t *testing.T) {
	t.Parallel()
	store, _ := newTokenStore(t)
	require.NoError(t, store.SaveOAuthToken(t.Context(), "github", "https://github.com", sampleToken()))
	require.NoError(t, store.SaveAccessTokens(t.Context(), "demo-org", []dashboard.AccessToken{
		{Org: "demo-org", ID: 1, Name: "release-bot", Owner: "demo-user", ExpiresAt: time.Now()},
	}))

	require.NoError(t, store.DisconnectForge(t.Context(), "github"))

	got, err := store.AccessTokens(t.Context(), "demo-org")
	require.NoError(t, err)
	assert.Empty(t, got)
}
