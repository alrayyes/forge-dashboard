package settings_test

import (
	"testing"

	"github.com/alrayyes/forge-dashboard/internal/settings"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

// requireKept fails unless everything an app change keeps is still saved.
func requireKept(t *testing.T, store *settings.Store) {
	t.Helper()

	got, err := store.Get(t.Context())
	require.NoError(t, err)
	assert.Equal(t, [2]string{"gh-pasted", "octocat"}, [2]string{got.GitHubToken, got.GitHubUsername}, "the personal access token")
	assert.Equal(t, [2]string{"hook-token", "hook-secret"}, [2]string{got.WebhookToken, got.WebhookSecret})
	assert.Equal(t, "kept", got.RenovateRebaseLabel)
	assert.Equal(t, [3]string{"https://git.example.com", "fj-pasted", "alice"},
		[3]string{got.ForgejoURL, got.ForgejoToken, got.ForgejoUsername}, "Forgejo")

	linked, err := store.HasOAuthToken(t.Context(), "forgejo")
	require.NoError(t, err)
	assert.True(t, linked, "Forgejo's sign-in")
}

// requireForgotten fails unless the sign-in and everything of the old app's is gone.
func requireForgotten(t *testing.T, store *settings.Store) {
	t.Helper()

	linked, err := store.HasOAuthToken(t.Context(), "github")
	require.NoError(t, err)
	assert.False(t, linked, "the sign-in")

	rows, err := store.Installations(t.Context())
	require.NoError(t, err)
	assert.Empty(t, rows, "every installation, suspended ones too")

	got, err := store.Get(t.Context())
	require.NoError(t, err)
	assert.Zero(t, got.GitHubAppInstallationID, "the installation reads would use")

	added, err := store.AddNewlyListedInstallations(t.Context(), []settings.Installation{{ID: 9}})
	require.NoError(t, err)
	assert.False(t, added, "the first listing after a change saves none, as on a new database")
}

func TestStore_ForgetGitHubSignIn_RemovesTheLinkAndInstallationsOnly(t *testing.T) {
	t.Parallel()
	store, _ := bothForgesSaved(t)

	require.NoError(t, store.ForgetGitHubSignIn(t.Context()))

	requireForgotten(t, store)
	requireKept(t, store)
}

func TestStore_ForgetGitHubSignIn_WithNothingSaved_CreatesNoSettings(t *testing.T) {
	t.Parallel()
	store, _ := newTokenStore(t)

	require.NoError(t, store.ForgetGitHubSignIn(t.Context()))

	_, err := store.Get(t.Context())
	assert.ErrorIs(t, err, settings.ErrNotFound)
}

func TestStore_RemoveGitHubAppForgettingSignIn_IsOneChange(t *testing.T) {
	t.Parallel()
	store, _ := bothForgesSaved(t)
	require.NoError(t, store.SaveGitHubApp(t.Context(), sampleApp()))

	require.NoError(t, store.RemoveGitHubAppForgettingSignIn(t.Context()))

	_, found, err := store.GitHubApp(t.Context())
	require.NoError(t, err)
	assert.False(t, found, "the saved app")
	requireForgotten(t, store)
	requireKept(t, store)
}

func TestStore_ReconcileGitHubApp_FirstStartBindsAndKeepsEverything(t *testing.T) {
	t.Parallel()
	store, _ := bothForgesSaved(t)

	forgot, err := store.ReconcileGitHubApp(t.Context(), 111)
	require.NoError(t, err)
	assert.False(t, forgot, "a database from before the app was recorded can't be shown to differ")

	linked, err := store.HasOAuthToken(t.Context(), "github")
	require.NoError(t, err)
	assert.True(t, linked)
}

func TestStore_ReconcileGitHubApp_SameAppKeepsEverything(t *testing.T) {
	t.Parallel()
	store, _ := bothForgesSaved(t)
	_, err := store.ReconcileGitHubApp(t.Context(), 111)
	require.NoError(t, err)

	forgot, err := store.ReconcileGitHubApp(t.Context(), 111)
	require.NoError(t, err)
	assert.False(t, forgot)

	rows, err := store.Installations(t.Context())
	require.NoError(t, err)
	assert.Len(t, rows, 2)
}

func TestStore_ReconcileGitHubApp_ADifferentAppForgetsTheOldOnesData(t *testing.T) {
	t.Parallel()
	store, _ := bothForgesSaved(t)
	_, err := store.ReconcileGitHubApp(t.Context(), 111)
	require.NoError(t, err)

	forgot, err := store.ReconcileGitHubApp(t.Context(), 222)
	require.NoError(t, err)
	assert.True(t, forgot)
	requireForgotten(t, store)
	requireKept(t, store)

	forgot, err = store.ReconcileGitHubApp(t.Context(), 222)
	require.NoError(t, err)
	assert.False(t, forgot, "the new app is the recorded one now")
}

func TestStore_ReconcileGitHubApp_NoAppInEffectChangesNothing(t *testing.T) {
	t.Parallel()
	store, _ := bothForgesSaved(t)
	_, err := store.ReconcileGitHubApp(t.Context(), 111)
	require.NoError(t, err)

	forgot, err := store.ReconcileGitHubApp(t.Context(), 0)
	require.NoError(t, err)
	assert.False(t, forgot, "an unreadable saved app looks like none, and must not cost the sign-in")

	linked, err := store.HasOAuthToken(t.Context(), "github")
	require.NoError(t, err)
	assert.True(t, linked)
}

func TestStore_BoundGitHubApp_IsRecordedByReconcileAndForgottenNever(t *testing.T) {
	t.Parallel()
	store, _ := newTokenStore(t)

	_, known, err := store.BoundGitHubApp(t.Context())
	require.NoError(t, err)
	assert.False(t, known)

	_, err = store.ReconcileGitHubApp(t.Context(), 111)
	require.NoError(t, err)
	require.NoError(t, store.ForgetGitHubSignIn(t.Context()))

	id, known, err := store.BoundGitHubApp(t.Context())
	require.NoError(t, err)
	assert.True(t, known)
	assert.Equal(t, int64(111), id, "a forgotten sign-in doesn't change which app the board runs as")
}
