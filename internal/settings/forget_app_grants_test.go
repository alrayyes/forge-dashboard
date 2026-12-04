package settings_test

import (
	"testing"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

// What a GitHub App granted is of no use to another App, so changing the App
// forgets it. A pasted token or username belongs to the person, not the App.
func TestStore_ForgetGitHubAppGrants_RemovesTheSignInAndInstallationsOnly(t *testing.T) {
	t.Parallel()
	store, db := bothForgesSaved(t)

	require.NoError(t, store.ForgetGitHubAppGrants(t.Context()))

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
