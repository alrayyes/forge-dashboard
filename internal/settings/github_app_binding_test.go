package settings_test

import (
	"testing"

	"github.com/alrayyes/forge-dashboard/internal/settings"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

func boundTo(t *testing.T, store *settings.Store) (int64, bool) {
	t.Helper()

	id, known, err := store.BoundGitHubApp(t.Context())
	require.NoError(t, err)

	return id, known
}

func signedIn(t *testing.T, store *settings.Store) bool {
	t.Helper()

	linked, err := store.HasOAuthToken(t.Context(), "github")
	require.NoError(t, err)

	return linked
}

func TestStore_ForgetGitHubAppGrants_RecordsTheAppThatComesNext(t *testing.T) {
	t.Parallel()
	store, _ := bothForgesSaved(t)
	_, err := store.ReconcileGitHubApp(t.Context(), 222)
	require.NoError(t, err)

	require.NoError(t, store.ForgetGitHubAppGrants(t.Context(), 111))

	id, known := boundTo(t, store)
	assert.True(t, known)
	assert.Equal(t, int64(111), id)

	result, err := store.ReconcileGitHubApp(t.Context(), 111)
	require.NoError(t, err)
	assert.Equal(t, settings.GitHubAppReconcile{}, result, "the change was already made, so the next start finds nothing to forget")
}

func TestStore_DeleteGitHubAppAndGrants_RecordsTheAppThatComesNext_AndNoneClearsIt(t *testing.T) {
	t.Parallel()
	store, _ := bothForgesSaved(t)
	require.NoError(t, store.SaveGitHubApp(t.Context(), sampleApp()))
	_, err := store.ReconcileGitHubApp(t.Context(), 222)
	require.NoError(t, err)

	require.NoError(t, store.DeleteGitHubAppAndGrants(t.Context(), 111))
	id, known := boundTo(t, store)
	assert.True(t, known)
	assert.Equal(t, int64(111), id)

	require.NoError(t, store.DeleteGitHubAppAndGrants(t.Context(), 0))
	_, known = boundTo(t, store)
	assert.False(t, known)
}

func TestStore_ForgetGitHubAppGrants_WhenRecordingFails_LeavesEverything(t *testing.T) {
	t.Parallel()
	store, db := bothForgesSaved(t)
	require.NoError(t, store.SaveGitHubApp(t.Context(), sampleApp()))
	_, err := db.ExecContext(t.Context(), `DROP TABLE github_app_binding`)
	require.NoError(t, err)

	require.Error(t, store.ForgetGitHubAppGrants(t.Context(), 111))

	assert.True(t, signedIn(t, store), "the sign-in stays when the change fails")

	rows, err := store.Installations(t.Context())
	require.NoError(t, err)
	assert.Len(t, rows, 2, "the installations stay with the sign-in")

	_, found, err := store.GitHubApp(t.Context())
	require.NoError(t, err)
	assert.True(t, found, "the saved app is untouched")
}

func TestStore_DeleteGitHubAppAndGrants_WhenRecordingFails_LeavesEverything(t *testing.T) {
	t.Parallel()
	store, db := bothForgesSaved(t)
	require.NoError(t, store.SaveGitHubApp(t.Context(), sampleApp()))
	_, err := db.ExecContext(t.Context(), `DROP TABLE github_app_binding`)
	require.NoError(t, err)

	require.Error(t, store.DeleteGitHubAppAndGrants(t.Context(), 111))

	assert.True(t, signedIn(t, store))

	_, found, err := store.GitHubApp(t.Context())
	require.NoError(t, err)
	assert.True(t, found, "the app stays with the sign-in it belongs to")
}

func TestStore_ReconcileGitHubApp_FirstStartBindsAndKeepsTheSignInUnchecked(t *testing.T) {
	t.Parallel()
	store, _ := bothForgesSaved(t)

	result, err := store.ReconcileGitHubApp(t.Context(), 111)
	require.NoError(t, err)
	assert.Equal(t, settings.GitHubAppReconcile{Unchecked: true}, result, "a database from before the app was recorded can't be shown to differ")
	assert.True(t, signedIn(t, store))

	id, known := boundTo(t, store)
	assert.True(t, known)
	assert.Equal(t, int64(111), id)
}

func TestStore_ReconcileGitHubApp_FirstStartWithNoSignInHasNothingToSay(t *testing.T) {
	t.Parallel()
	store, _ := newTokenStore(t)

	result, err := store.ReconcileGitHubApp(t.Context(), 111)
	require.NoError(t, err)
	assert.Equal(t, settings.GitHubAppReconcile{}, result)
}

func TestStore_Init_OnADatabaseWithASignInButNoRecordedApp_KeepsItAtFirstStart(t *testing.T) {
	t.Parallel()
	store, db := bothForgesSaved(t)
	_, err := db.ExecContext(t.Context(), `DROP TABLE github_app_binding`)
	require.NoError(t, err)

	require.NoError(t, store.Init(t.Context()), "the table comes back on the next start")

	_, known := boundTo(t, store)
	assert.False(t, known)

	result, err := store.ReconcileGitHubApp(t.Context(), 111)
	require.NoError(t, err)
	assert.Equal(t, settings.GitHubAppReconcile{Unchecked: true}, result)

	rows, err := store.Installations(t.Context())
	require.NoError(t, err)
	assert.Len(t, rows, 2)
}

func TestStore_ReconcileGitHubApp_SameAppKeepsEverything(t *testing.T) {
	t.Parallel()
	store, _ := bothForgesSaved(t)
	_, err := store.ReconcileGitHubApp(t.Context(), 111)
	require.NoError(t, err)

	result, err := store.ReconcileGitHubApp(t.Context(), 111)
	require.NoError(t, err)
	assert.Equal(t, settings.GitHubAppReconcile{}, result)
	assert.True(t, signedIn(t, store))

	rows, err := store.Installations(t.Context())
	require.NoError(t, err)
	assert.Len(t, rows, 2)
}

func TestStore_ReconcileGitHubApp_ADifferentAppForgetsTheOldOnesGrantsAndKeepsTheRest(t *testing.T) {
	t.Parallel()
	store, _ := bothForgesSaved(t)
	_, err := store.ReconcileGitHubApp(t.Context(), 111)
	require.NoError(t, err)

	result, err := store.ReconcileGitHubApp(t.Context(), 222)
	require.NoError(t, err)
	assert.Equal(t, settings.GitHubAppReconcile{Forgot: true}, result)
	assert.False(t, signedIn(t, store))

	rows, err := store.Installations(t.Context())
	require.NoError(t, err)
	assert.Empty(t, rows)

	got, err := store.Get(t.Context())
	require.NoError(t, err)
	assert.Equal(t, [2]string{"gh-pasted", "octocat"}, [2]string{got.GitHubToken, got.GitHubUsername}, "the pasted token stays")

	result, err = store.ReconcileGitHubApp(t.Context(), 222)
	require.NoError(t, err)
	assert.Equal(t, settings.GitHubAppReconcile{}, result, "the new app is the recorded one now")
}

func TestStore_ReconcileGitHubApp_ADifferentAppWithNoSignIn_DoesNotClaimAForgetting(t *testing.T) {
	t.Parallel()
	store, _ := newTokenStore(t)
	_, err := store.ReconcileGitHubApp(t.Context(), 111)
	require.NoError(t, err)

	result, err := store.ReconcileGitHubApp(t.Context(), 222)
	require.NoError(t, err)
	assert.Equal(t, settings.GitHubAppReconcile{}, result)

	id, _ := boundTo(t, store)
	assert.Equal(t, int64(222), id)
}

func TestStore_ReconcileGitHubApp_NoAppInEffectChangesNothingAndNeverRecordsNone(t *testing.T) {
	t.Parallel()
	store, _ := bothForgesSaved(t)
	_, err := store.ReconcileGitHubApp(t.Context(), 111)
	require.NoError(t, err)

	result, err := store.ReconcileGitHubApp(t.Context(), 0)
	require.NoError(t, err)
	assert.Equal(t, settings.GitHubAppReconcile{}, result, "an unreadable saved app looks like none, and must not cost the sign-in")
	assert.True(t, signedIn(t, store))

	id, known := boundTo(t, store)
	assert.True(t, known)
	assert.Equal(t, int64(111), id)
}
