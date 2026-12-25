package main

// package main for the reason build_sources_test.go gives.

import (
	"database/sql"
	"path/filepath"
	"testing"

	"github.com/alrayyes/forge-dashboard/internal/dashboard"
	"github.com/alrayyes/forge-dashboard/internal/dbdsn"
	"github.com/alrayyes/forge-dashboard/internal/oauth"
	"github.com/alrayyes/forge-dashboard/internal/settings"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
	"golang.org/x/oauth2"
)

// A restart builds the sources from what is saved, so this is what keeps a
// disconnected forge from coming back. Unlinking GitHub leaves the App's
// installations, which are read without the account.
func TestBuildSources_AfterADisconnect(t *testing.T) {
	t.Parallel()

	for forge, left := range map[string][]dashboard.Forge{
		"github":  {dashboard.ForgeGitHub, dashboard.ForgeForgejo},
		"forgejo": {dashboard.ForgeGitHub},
	} {
		t.Run(forge, func(t *testing.T) {
			t.Parallel()
			store := savedSettings(t)
			require.NoError(t, store.Set(t.Context(), settings.Credentials{
				ForgejoURL: "https://git.example.com", ForgejoAccount: "alice",
			}))
			require.NoError(t, store.SaveInstallation(t.Context(), settings.Installation{ID: 42, AccountLogin: "octocat"}))
			// Signed in through the same store, so only the disconnect can stop
			// the Forgejo source: the address it needs stays saved.
			require.NoError(t, store.SaveOAuthToken(t.Context(), "forgejo", "https://git.example.com", &oauth2.Token{AccessToken: "a"}))
			linked := oauth.NewForgejo(t.Context(), "https://dash.example.com/cb", store)
			build := buildSources(newTestAuthStore(t), nil, 1, testGitHubAppPrivateKeyPEM, nil, linked, nil)

			require.NoError(t, store.DisconnectForge(t.Context(), forge))

			creds, err := store.Get(t.Context())
			require.NoError(t, err)
			var built []dashboard.Forge
			for _, s := range build(creds) {
				built = append(built, s.Forge())
			}
			assert.ElementsMatch(t, left, built)
		})
	}
}

func savedSettings(t *testing.T) *settings.Store {
	t.Helper()

	path := filepath.Join(t.TempDir(), "settings.db")
	db, err := sql.Open("sqlite", dbdsn.For(path))
	require.NoError(t, err)
	t.Cleanup(func() { _ = db.Close() })
	cipher, err := settings.NewCipher("MDEyMzQ1Njc4OTAxMjM0NTY3ODkwMTIzNDU2Nzg5MDE=")
	require.NoError(t, err)
	store := settings.NewStore(db, cipher)
	require.NoError(t, store.Init(t.Context()))

	return store
}
