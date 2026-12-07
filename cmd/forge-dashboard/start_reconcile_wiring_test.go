package main

import (
	"path/filepath"
	"testing"

	"github.com/alrayyes/forge-dashboard/internal/settings"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

// The start is stopped by a bad TRUSTED_PROXIES, which run reads after the
// GitHub App, so nothing listens and nothing asks a forge.
func TestRun_ReconcilesTheStoredGrantsAgainstTheAppItLoads(t *testing.T) {
	t.Setenv("DB_PATH", filepath.Join(t.TempDir(), "forge-dashboard.db"))
	t.Setenv("ENCRYPTION_KEY", upgradeTestKey)
	t.Setenv("GITHUB_APP_ID", "")
	t.Setenv("GITHUB_APP_SLUG", "")
	t.Setenv("WEBHOOK_MIN_INTERVAL", "")
	t.Setenv("TRUSTED_PROXIES", "not-an-address")

	db, err := openUpgradedDatabase(t.Context())
	require.NoError(t, err)
	t.Cleanup(func() { _ = db.Close() })
	store, err := buildStores(t.Context(), db)
	require.NoError(t, err)
	require.NoError(t, store.SaveGitHubApp(t.Context(), settings.GitHubApp{
		ID: 42, ClientID: "client", ClientSecret: "secret", PrivateKeyPEM: "key",
	}))

	require.ErrorContains(t, run(), "TRUSTED_PROXIES")

	bound, known, err := store.BoundGitHubApp(t.Context())
	require.NoError(t, err)
	assert.True(t, known, "the start records which app the stored grants belong to")
	assert.Equal(t, int64(42), bound, "and it is the app it loaded")
}
