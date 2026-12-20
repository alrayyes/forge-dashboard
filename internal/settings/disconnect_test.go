package settings_test

import (
	"database/sql"
	"testing"

	"github.com/alrayyes/forge-dashboard/internal/settings"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

// bothForgesSaved is a store with everything either forge can have saved.
func bothForgesSaved(t *testing.T) (*settings.Store, *sql.DB) {
	t.Helper()

	store, db := newTokenStore(t)
	creds := settings.Credentials{
		GitHubToken: "gh-pasted",
		ForgejoURL:  "https://git.example.com", ForgejoAccount: "alice",
		RenovateRebaseLabel: "kept",
	}
	require.NoError(t, store.SaveOAuthToken(t.Context(), "github", "https://github.com", sampleToken()))
	require.NoError(t, store.SaveForgejoLink(t.Context(), settings.ForgejoLink{
		Instance: "https://git.example.com", Account: "alice", ClientID: "client-1", Token: sampleToken(),
	}))
	require.NoError(t, store.Set(t.Context(), creds))
	require.NoError(t, store.SaveInstallation(t.Context(), settings.Installation{ID: 1, AccountLogin: "octocat"}))
	require.NoError(t, store.SaveInstallation(t.Context(), settings.Installation{ID: 2, AccountLogin: "acme"}))
	require.NoError(t, store.SetInstallationSuspended(t.Context(), 2, true))
	_, err := db.ExecContext(t.Context(),
		`UPDATE settings SET webhook_token = 'hook-token', webhook_secret = 'hook-secret'`)
	require.NoError(t, err)

	return store, db
}

func TestStore_DisconnectForge_GitHub_RemovesEverythingSavedForIt(t *testing.T) {
	t.Parallel()
	store, _ := bothForgesSaved(t)

	require.NoError(t, store.DisconnectForge(t.Context(), "github"))

	got, err := store.Get(t.Context())
	require.NoError(t, err)
	assert.Empty(t, got.GitHubToken, "the pasted token")
	assert.Empty(t, got.GitHubAppInstallationIDs, "the installations reads would use")

	rows, err := store.Installations(t.Context())
	require.NoError(t, err)
	assert.Empty(t, rows, "every installation, suspended ones too")

	linked, err := store.HasOAuthToken(t.Context(), "github")
	require.NoError(t, err)
	assert.False(t, linked, "the sign-in")
}

func TestStore_DisconnectForge_GitHub_LeavesForgejoAndTheRestAlone(t *testing.T) {
	t.Parallel()
	store, _ := bothForgesSaved(t)

	require.NoError(t, store.DisconnectForge(t.Context(), "github"))

	got, err := store.Get(t.Context())
	require.NoError(t, err)
	assert.Equal(t, [2]string{"https://git.example.com", "alice"},
		[2]string{got.ForgejoURL, got.ForgejoAccount})
	assert.Equal(t, [2]string{"hook-token", "hook-secret"}, [2]string{got.WebhookToken, got.WebhookSecret})
	assert.Equal(t, "kept", got.RenovateRebaseLabel)

	linked, err := store.HasOAuthToken(t.Context(), "forgejo")
	require.NoError(t, err)
	assert.True(t, linked, "Forgejo's sign-in")

	id, err := store.OAuthClientID(t.Context(), "forgejo")
	require.NoError(t, err)
	assert.Equal(t, "client-1", id)
}

func TestStore_DisconnectForge_Forgejo_RemovesEverythingSavedForIt(t *testing.T) {
	t.Parallel()
	store, _ := bothForgesSaved(t)

	require.NoError(t, store.DisconnectForge(t.Context(), "forgejo"))

	got, err := store.Get(t.Context())
	require.NoError(t, err)
	assert.Empty(t, got.ForgejoAccount)

	linked, err := store.HasOAuthToken(t.Context(), "forgejo")
	require.NoError(t, err)
	assert.False(t, linked, "the sign-in")
}

// The owner typed both, so signing in again needs neither a second time.
func TestStore_DisconnectForge_Forgejo_KeepsTheAddressAndTheClientID(t *testing.T) {
	t.Parallel()
	store, _ := bothForgesSaved(t)

	require.NoError(t, store.DisconnectForge(t.Context(), "forgejo"))

	got, err := store.Get(t.Context())
	require.NoError(t, err)
	assert.Equal(t, "https://git.example.com", got.ForgejoURL)

	id, err := store.OAuthClientID(t.Context(), "forgejo")
	require.NoError(t, err)
	assert.Equal(t, "client-1", id)
}

func TestStore_DisconnectForge_Forgejo_LeavesGitHubAlone(t *testing.T) {
	t.Parallel()
	store, _ := bothForgesSaved(t)

	require.NoError(t, store.DisconnectForge(t.Context(), "forgejo"))

	got, err := store.Get(t.Context())
	require.NoError(t, err)
	assert.Equal(t, "gh-pasted", got.GitHubToken)
	assert.Equal(t, []int64{1}, got.GitHubAppInstallationIDs)
	assert.Equal(t, "hook-token", got.WebhookToken)

	linked, err := store.HasOAuthToken(t.Context(), "github")
	require.NoError(t, err)
	assert.True(t, linked)
}

func TestStore_DisconnectForge_WithNothingSaved_CreatesNoSettings(t *testing.T) {
	t.Parallel()
	store, _ := newTokenStore(t)

	require.NoError(t, store.DisconnectForge(t.Context(), "github"))

	_, err := store.Get(t.Context())
	assert.ErrorIs(t, err, settings.ErrNotFound)
}

func TestStore_DisconnectForge_AnUnknownForge_IsRefusedAndRemovesNothing(t *testing.T) {
	t.Parallel()
	store, _ := bothForgesSaved(t)

	require.Error(t, store.DisconnectForge(t.Context(), "gitlab"))

	linked, err := store.HasOAuthToken(t.Context(), "github")
	require.NoError(t, err)
	assert.True(t, linked)
}
