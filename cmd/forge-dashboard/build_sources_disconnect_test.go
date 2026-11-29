package main

// package main for the reason build_sources_test.go gives.

import (
	"database/sql"
	"log/slog"
	"path/filepath"
	"testing"

	"github.com/alrayyes/forge-dashboard/internal/dashboard"
	"github.com/alrayyes/forge-dashboard/internal/dbdsn"
	"github.com/alrayyes/forge-dashboard/internal/dbmigrate"
	"github.com/alrayyes/forge-dashboard/internal/settings"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

// A restart builds the sources from what is saved, so this is what keeps a
// disconnected forge from coming back.
func TestBuildSources_ADisconnectedForgeGetsNoSource(t *testing.T) {
	t.Parallel()

	for forge, left := range map[string]dashboard.Forge{
		"github":  dashboard.ForgeForgejo,
		"forgejo": dashboard.ForgeGitHub,
	} {
		t.Run(forge, func(t *testing.T) {
			t.Parallel()
			store := savedSettings(t)
			require.NoError(t, store.Set(t.Context(), settings.Credentials{
				GitHubToken: "gh", GitHubUsername: "octocat",
				ForgejoURL: "https://git.example.com", ForgejoToken: "fj", ForgejoUsername: "alice",
			}))
			require.NoError(t, store.SaveInstallation(t.Context(), settings.Installation{ID: 42, AccountLogin: "octocat"}))
			build := buildSources(newTestAuthStore(t), nil, 1, testGitHubAppPrivateKeyPEM, nil, nil, nil)

			require.NoError(t, store.DisconnectForge(t.Context(), forge))

			creds, err := store.Get(t.Context())
			require.NoError(t, err)
			var built []dashboard.Forge
			for _, s := range build(creds) {
				built = append(built, s.Forge())
			}
			assert.Equal(t, []dashboard.Forge{left}, built)
		})
	}
}

func savedSettings(t *testing.T) *settings.Store {
	t.Helper()

	path := filepath.Join(t.TempDir(), "settings.db")
	db, err := sql.Open("sqlite", dbdsn.For(path))
	require.NoError(t, err)
	t.Cleanup(func() { _ = db.Close() })
	_, err = dbmigrate.Run(t.Context(), db, path, settings.MigrationSteps(slog.Default()), slog.Default())
	require.NoError(t, err)
	cipher, err := settings.NewCipher("MDEyMzQ1Njc4OTAxMjM0NTY3ODkwMTIzNDU2Nzg5MDE=")
	require.NoError(t, err)
	store := settings.NewStore(db, cipher)
	require.NoError(t, store.Init(t.Context()))

	return store
}
