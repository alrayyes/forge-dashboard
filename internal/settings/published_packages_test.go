package settings_test

import (
	"testing"
	"time"

	"github.com/alrayyes/forge-dashboard/internal/dashboard"
	"github.com/alrayyes/forge-dashboard/internal/settings"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

func published(version string, at time.Time) dashboard.PublishedPackage {
	return dashboard.PublishedPackage{
		Forge: dashboard.ForgeGitHub, Repo: "demo-lab/portal", Type: "npm", Name: "portal",
		Version: version, URL: "https://github.com/demo-lab/portal/packages/1", At: at,
	}
}

func TestStore_PublishedPackages_NoneRecorded_IsEmptyNotNil(t *testing.T) {
	t.Parallel()

	got, err := newTestStore(t).PublishedPackages(t.Context())

	require.NoError(t, err)
	assert.NotNil(t, got)
	assert.Empty(t, got)
}

func TestStore_RecordPublishedPackage_ListsWhatItStored(t *testing.T) {
	t.Parallel()
	store := newTestStore(t)
	at := time.Date(2026, 12, 20, 9, 0, 0, 0, time.UTC)
	require.NoError(t, store.RecordPublishedPackage(t.Context(), published("2.4.1", at)))

	got, err := store.PublishedPackages(t.Context())

	require.NoError(t, err)
	require.Len(t, got, 1)
	assert.Equal(t, "2.4.1", got[0].Version)
	assert.Equal(t, "npm", got[0].Type)
	assert.Equal(t, dashboard.ForgeGitHub, got[0].Forge)
	assert.True(t, at.Equal(got[0].At))
}

func TestStore_RecordPublishedPackage_AgainKeepsOneLine(t *testing.T) {
	t.Parallel()
	store := newTestStore(t)
	at := time.Date(2026, 12, 20, 9, 0, 0, 0, time.UTC)
	require.NoError(t, store.RecordPublishedPackage(t.Context(), published("2.4.1", at)))
	require.NoError(t, store.RecordPublishedPackage(t.Context(), published("2.4.1", at.Add(time.Hour))))

	got, err := store.PublishedPackages(t.Context())

	require.NoError(t, err)
	assert.Len(t, got, 1)
}

func TestStore_RecordPublishedPackage_KeepsOnlyTheNewestVersionsOfOnePackage(t *testing.T) {
	t.Parallel()
	store := newTestStore(t)
	at := time.Date(2026, 12, 1, 0, 0, 0, 0, time.UTC)
	for i := range settings.PackageVersionsKept + 5 {
		require.NoError(t, store.RecordPublishedPackage(t.Context(), published("1.0."+string(rune('a'+i)), at.Add(time.Duration(i)*time.Hour))))
	}

	got, err := store.PublishedPackages(t.Context())

	require.NoError(t, err)
	assert.Len(t, got, settings.PackageVersionsKept)
}

func TestStore_RemovePublishedPackage_DropsThatVersionOnly(t *testing.T) {
	t.Parallel()
	store := newTestStore(t)
	at := time.Date(2026, 12, 20, 9, 0, 0, 0, time.UTC)
	require.NoError(t, store.RecordPublishedPackage(t.Context(), published("2.4.1", at)))
	require.NoError(t, store.RecordPublishedPackage(t.Context(), published("2.4.2", at)))

	require.NoError(t, store.RemovePublishedPackage(t.Context(), published("2.4.1", at)))

	got, err := store.PublishedPackages(t.Context())
	require.NoError(t, err)
	require.Len(t, got, 1)
	assert.Equal(t, "2.4.2", got[0].Version)
}

func TestStore_RemovePublishedPackage_OneNeverStored_IsNotAnError(t *testing.T) {
	t.Parallel()

	err := newTestStore(t).RemovePublishedPackage(t.Context(), published("9.9.9", time.Now()))

	require.NoError(t, err)
}

func TestStore_RemovePublishedPackage_LeavesTheSameVersionOnAnotherForge(t *testing.T) {
	t.Parallel()
	store := newTestStore(t)
	at := time.Date(2026, 12, 20, 9, 0, 0, 0, time.UTC)
	other := published("2.4.1", at)
	other.Forge = dashboard.ForgeForgejo
	require.NoError(t, store.RecordPublishedPackage(t.Context(), published("2.4.1", at)))
	require.NoError(t, store.RecordPublishedPackage(t.Context(), other))

	require.NoError(t, store.RemovePublishedPackage(t.Context(), other))

	got, err := store.PublishedPackages(t.Context())
	require.NoError(t, err)
	require.Len(t, got, 1)
	assert.Equal(t, dashboard.ForgeGitHub, got[0].Forge)
}
