package settings_test

import (
	"testing"

	"github.com/alrayyes/forge-dashboard/internal/settings"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

func installationIDs(t *testing.T, store *settings.Store) []int64 {
	t.Helper()

	rows, err := store.Installations(t.Context())
	require.NoError(t, err)

	var out []int64
	for _, in := range rows {
		out = append(out, in.ID)
	}

	return out
}

func TestStore_AddNewlyListedInstallations_AddsOnlyWhatNoEarlierListingHad(t *testing.T) {
	t.Parallel()

	store, _ := newTokenStore(t)

	added, err := store.AddNewlyListedInstallations(t.Context(), []settings.Installation{{ID: 100}})
	require.NoError(t, err)
	assert.False(t, added, "the first listing")
	assert.Empty(t, installationIDs(t, store))

	added, err = store.AddNewlyListedInstallations(t.Context(), []settings.Installation{{ID: 100}, {ID: 200}})
	require.NoError(t, err)
	assert.True(t, added)
	assert.Equal(t, []int64{200}, installationIDs(t, store))

	added, err = store.AddNewlyListedInstallations(t.Context(), []settings.Installation{{ID: 100}, {ID: 200}})
	require.NoError(t, err)
	assert.False(t, added)
}

func TestStore_AddNewlyListedInstallations_AfterAnEmptyListing_AddsTheNextOne(t *testing.T) {
	t.Parallel()

	store, _ := newTokenStore(t)
	require.NoError(t, store.RecordListedInstallations(t.Context(), nil))

	added, err := store.AddNewlyListedInstallations(t.Context(), []settings.Installation{{ID: 100}})

	require.NoError(t, err)
	assert.True(t, added)
	got, err := store.Get(t.Context())
	require.NoError(t, err)
	assert.Equal(t, []int64{100}, got.GitHubAppInstallationIDs)
}

// An older release leaves an ID in the settings column with no row. Adding
// another must not lose it.
func TestStore_AddNewlyListedInstallations_KeepsAnIDOnlyTheOldColumnHolds(t *testing.T) {
	t.Parallel()

	store, db := newTokenStore(t)
	require.NoError(t, store.Set(t.Context(), settings.Credentials{}))
	_, err := db.ExecContext(t.Context(), `UPDATE settings SET github_app_installation_id = 7`)
	require.NoError(t, err)
	require.NoError(t, store.RecordListedInstallations(t.Context(), []int64{7}))

	_, err = store.AddNewlyListedInstallations(t.Context(), []settings.Installation{{ID: 7}, {ID: 9}})

	require.NoError(t, err)
	got, err := store.Get(t.Context())
	require.NoError(t, err)
	assert.Equal(t, []int64{7, 9}, got.GitHubAppInstallationIDs)
}

// Set is the other way a saved installation is replaced.
func TestStore_AddNewlyListedInstallations_LeavesOneSetReplaced(t *testing.T) {
	t.Parallel()

	store, _ := newTokenStore(t)
	require.NoError(t, store.RecordListedInstallations(t.Context(), nil))
	require.NoError(t, store.Set(t.Context(), settings.Credentials{GitHubAppInstallationID: 7}))
	require.NoError(t, store.Set(t.Context(), settings.Credentials{}))

	added, err := store.AddNewlyListedInstallations(t.Context(), []settings.Installation{{ID: 7}})

	require.NoError(t, err)
	assert.False(t, added)
}

func TestStore_DisconnectForge_GitHub_ForgetsWhatWasListed(t *testing.T) {
	t.Parallel()

	store, db := bothForgesSaved(t)
	require.NoError(t, store.RecordListedInstallations(t.Context(), []int64{1, 2}))

	require.NoError(t, store.DisconnectForge(t.Context(), "github"))

	var n int
	require.NoError(t, db.QueryRowContext(t.Context(),
		`SELECT (SELECT COUNT(*) FROM github_app_known_installations) + (SELECT COUNT(*) FROM github_app_listing)`).Scan(&n))
	assert.Zero(t, n)
}
