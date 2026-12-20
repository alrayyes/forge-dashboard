package settings_test

import (
	"testing"

	"github.com/alrayyes/forge-dashboard/internal/settings"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

func TestStore_Installations_NoneSaved_IsEmpty(t *testing.T) {
	t.Parallel()

	store, _ := newTokenStore(t)

	got, err := store.Installations(t.Context())

	require.NoError(t, err)
	assert.Empty(t, got)
}

func TestStore_SaveInstallation_ListsInTheOrderTheyWereAdded(t *testing.T) {
	t.Parallel()

	store, _ := newTokenStore(t)
	require.NoError(t, store.SaveInstallation(t.Context(), settings.Installation{ID: 900, AccountLogin: "later-id-first"}))
	require.NoError(t, store.SaveInstallation(t.Context(), settings.Installation{ID: 5, AccountLogin: "acme"}))

	got, err := store.Installations(t.Context())

	require.NoError(t, err)
	require.Len(t, got, 2)
	assert.Equal(t, int64(900), got[0].ID)
	assert.Equal(t, int64(5), got[1].ID)
	assert.True(t, got[1].Enabled)
	assert.Equal(t, settings.InstallationConnected, got[1].Status)
}

func TestStore_SaveInstallation_SameIDTwice_KeepsOneRowInPlace(t *testing.T) {
	t.Parallel()

	store, _ := newTokenStore(t)
	require.NoError(t, store.SaveInstallation(t.Context(), settings.Installation{ID: 1, AccountLogin: "a"}))
	require.NoError(t, store.SaveInstallation(t.Context(), settings.Installation{ID: 2, AccountLogin: "b"}))
	require.NoError(t, store.SaveInstallation(t.Context(), settings.Installation{ID: 1, AccountLogin: "renamed"}))

	got, err := store.Installations(t.Context())

	require.NoError(t, err)
	require.Len(t, got, 2)
	assert.Equal(t, "renamed", got[0].AccountLogin)
	assert.Equal(t, int64(1), got[0].ID)
}

func TestStore_Get_ReadsTheAppInstallationFromTheFirstEnabledRow(t *testing.T) {
	t.Parallel()

	store, _ := newTokenStore(t)
	require.NoError(t, store.Set(t.Context(), settings.Credentials{}))
	require.NoError(t, store.SaveInstallation(t.Context(), settings.Installation{ID: 77, AccountLogin: "acme"}))

	c, err := store.Get(t.Context())

	require.NoError(t, err)
	assert.Equal(t, []int64{77}, c.GitHubAppInstallationIDs)
}

func TestStore_Get_ListsEveryEnabledInstallationInOrder(t *testing.T) {
	t.Parallel()

	store, _ := newTokenStore(t)
	require.NoError(t, store.Set(t.Context(), settings.Credentials{}))
	require.NoError(t, store.SaveInstallation(t.Context(), settings.Installation{ID: 77, AccountLogin: "acme"}))
	require.NoError(t, store.SaveInstallation(t.Context(), settings.Installation{ID: 5, AccountLogin: "alice"}))

	c, err := store.Get(t.Context())

	require.NoError(t, err)
	assert.Equal(t, []int64{77, 5}, c.GitHubAppInstallationIDs)
}

func TestStore_Get_NoInstallations_ListsNone(t *testing.T) {
	t.Parallel()

	store, _ := newTokenStore(t)
	require.NoError(t, store.Set(t.Context(), settings.Credentials{}))

	c, err := store.Get(t.Context())

	require.NoError(t, err)
	assert.Empty(t, c.GitHubAppInstallationIDs)
}

// An installation can arrive before any settings are saved, and Get is what the
// board and the Settings form read it through.
func TestStore_SaveInstallation_BeforeAnySettings_IsReadByGet(t *testing.T) {
	t.Parallel()

	store, _ := newTokenStore(t)
	require.NoError(t, store.SaveInstallation(t.Context(), settings.Installation{ID: 77, AccountLogin: "acme"}))

	got, err := store.Get(t.Context())

	require.NoError(t, err)
	assert.Equal(t, []int64{77}, got.GitHubAppInstallationIDs)
}

func TestStore_SaveInstallation_OverSavedSettings_LeavesThemAlone(t *testing.T) {
	t.Parallel()

	store, _ := newTokenStore(t)
	require.NoError(t, store.Set(t.Context(), settings.Credentials{RenovateRebaseLabel: "retry"}))
	require.NoError(t, store.SaveInstallation(t.Context(), settings.Installation{ID: 77, AccountLogin: "acme"}))

	got, err := store.Get(t.Context())

	require.NoError(t, err)
	assert.Equal(t, "retry", got.RenovateRebaseLabel)
}
