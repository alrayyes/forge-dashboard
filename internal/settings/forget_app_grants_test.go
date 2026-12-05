package settings_test

import (
	"testing"

	"github.com/alrayyes/forge-dashboard/internal/settings"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

// What a GitHub App granted is of no use to another App, so changing the App
// forgets it. A pasted token or username belongs to the person, not the App.
func TestStore_ForgetGitHubAppGrants_RemovesTheSignInAndInstallationsOnly(t *testing.T) {
	t.Parallel()
	store, db := bothForgesSaved(t)

	require.NoError(t, store.ForgetGitHubAppGrants(t.Context(), 0))

	got, err := store.Get(t.Context())
	require.NoError(t, err)
	assert.Zero(t, got.GitHubAppInstallationID)
	assert.Equal(t, [2]string{"gh-pasted", "octocat"}, [2]string{got.GitHubToken, got.GitHubUsername}, "the pasted token and username stay")
	assert.Equal(t, "fj-pasted", got.ForgejoToken)

	rows, err := store.Installations(t.Context())
	require.NoError(t, err)
	assert.Empty(t, rows)

	var column int64
	require.NoError(t, db.QueryRowContext(t.Context(), `SELECT github_app_installation_id FROM settings`).Scan(&column))
	assert.Zero(t, column)

	linked, err := store.HasOAuthToken(t.Context(), "github")
	require.NoError(t, err)
	assert.False(t, linked)
	linked, err = store.HasOAuthToken(t.Context(), "forgejo")
	require.NoError(t, err)
	assert.True(t, linked)
}

// The client id a sign-in was granted to belongs to the App that granted it.
func TestStore_ForgetGitHubAppGrants_ForgetsTheGitHubClientIDAndStampsTheChange(t *testing.T) {
	t.Parallel()
	store, db := bothForgesSaved(t)
	_, err := db.ExecContext(t.Context(), `INSERT OR REPLACE INTO oauth_clients (forge, client_id) VALUES ('github', 'c1'), ('forgejo', 'f1')`)
	require.NoError(t, err)
	_, err = db.ExecContext(t.Context(), `UPDATE settings SET updated_at = '2000-01-01 00:00:00'`)
	require.NoError(t, err)

	require.NoError(t, store.ForgetGitHubAppGrants(t.Context(), 0))

	id, err := store.OAuthClientID(t.Context(), "github")
	require.NoError(t, err)
	assert.Empty(t, id)
	id, err = store.OAuthClientID(t.Context(), "forgejo")
	require.NoError(t, err)
	assert.Equal(t, "f1", id, "another forge's client stays")
	var stamped string
	require.NoError(t, db.QueryRowContext(t.Context(), `SELECT CAST(updated_at AS TEXT) FROM settings`).Scan(&stamped))
	assert.NotContains(t, stamped, "2000-01-01")
}

// Removing the saved App and what it granted is one change: a failure between
// the two can't leave a sign-in that belongs to an App that is gone.
func TestStore_DeleteGitHubAppAndGrants_RemovesBothTogether(t *testing.T) {
	t.Parallel()
	store, _ := bothForgesSaved(t)
	require.NoError(t, store.SaveGitHubApp(t.Context(), settings.GitHubApp{ID: 2, ClientID: "c2", ClientSecret: "s", PrivateKeyPEM: "k", Slug: "x", Name: "X", Owner: "o", WebhookSecret: "w"}))

	require.NoError(t, store.DeleteGitHubAppAndGrants(t.Context(), 0))

	_, found, err := store.GitHubApp(t.Context())
	require.NoError(t, err)
	assert.False(t, found)
	linked, err := store.HasOAuthToken(t.Context(), "github")
	require.NoError(t, err)
	assert.False(t, linked)
	rows, err := store.Installations(t.Context())
	require.NoError(t, err)
	assert.Empty(t, rows)
}
