package settings_test

import (
	"strconv"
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

func TestStore_AddNewlyListedInstallations_SavesEveryListedOneNotRemovedHere(t *testing.T) {
	t.Parallel()

	store, _ := newTokenStore(t)

	added, err := store.AddNewlyListedInstallations(t.Context(), []settings.Installation{{ID: 100}, {ID: 200}})
	require.NoError(t, err)
	assert.True(t, added, "the first listing saves what it lists, or an account connected before sign-in stays unsaved")
	assert.Equal(t, []int64{100, 200}, installationIDs(t, store))

	added, err = store.AddNewlyListedInstallations(t.Context(), []settings.Installation{{ID: 100}, {ID: 200}})
	require.NoError(t, err)
	assert.False(t, added)
}

func TestStore_AddNewlyListedInstallations_KeepsOneRemovedHereRemoved(t *testing.T) {
	t.Parallel()

	store, _ := newTokenStore(t)
	require.NoError(t, store.SaveInstallation(t.Context(), settings.Installation{ID: 100}))
	require.NoError(t, store.RemoveInstallation(t.Context(), 100))

	added, err := store.AddNewlyListedInstallations(t.Context(), []settings.Installation{{ID: 100}})

	require.NoError(t, err)
	assert.False(t, added)
	assert.Empty(t, installationIDs(t, store))
}

// A database an earlier release left holds IDs as known with nothing to say
// whether they were removed. They stay unsaved, as before.
func TestStore_AddNewlyListedInstallations_KeepsAKnownIDOfAnEarlierReleaseUnsaved(t *testing.T) {
	t.Parallel()

	store, db := newTokenStore(t)
	_, err := db.ExecContext(t.Context(), `INSERT INTO github_app_known_installations (installation_id) VALUES (100)`)
	require.NoError(t, err)

	added, err := store.AddNewlyListedInstallations(t.Context(), []settings.Installation{{ID: 100}})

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

// An older release leaves an ID in the settings column with no row. Removing
// it is a removal all the same.
func TestStore_AddNewlyListedInstallations_KeepsRemovedAnIDOnlyTheOldColumnHeld(t *testing.T) {
	t.Parallel()

	store, db := newTokenStore(t)
	require.NoError(t, store.Set(t.Context(), settings.Credentials{}))
	_, err := db.ExecContext(t.Context(), `UPDATE settings SET github_app_installation_id = 7`)
	require.NoError(t, err)
	require.NoError(t, store.RecordListedInstallations(t.Context(), []int64{7}))
	require.NoError(t, store.RemoveInstallation(t.Context(), 7))

	added, err := store.AddNewlyListedInstallations(t.Context(), []settings.Installation{{ID: 7}})

	require.NoError(t, err)
	assert.False(t, added)
	assert.Empty(t, installationIDs(t, store))
}

// The same removal when nothing was ever listed: only the old column held the
// ID, so there is no known row to flip.
func TestStore_AddNewlyListedInstallations_KeepsRemovedAnIDNoListingEverRecorded(t *testing.T) {
	t.Parallel()

	store, db := newTokenStore(t)
	require.NoError(t, store.Set(t.Context(), settings.Credentials{}))
	_, err := db.ExecContext(t.Context(), `UPDATE settings SET github_app_installation_id = 7`)
	require.NoError(t, err)
	require.NoError(t, store.RemoveInstallation(t.Context(), 7))

	added, err := store.AddNewlyListedInstallations(t.Context(), []settings.Installation{{ID: 7}})

	require.NoError(t, err)
	assert.False(t, added)
	assert.Empty(t, installationIDs(t, store))
}

func TestStore_RemoveInstallation_IgnoresAnIDThatCannotBeOne(t *testing.T) {
	t.Parallel()

	for _, id := range []int64{0, -1} {
		t.Run(strconv.FormatInt(id, 10), func(t *testing.T) {
			t.Parallel()

			store, db := newTokenStore(t)
			require.NoError(t, store.RemoveInstallation(t.Context(), id))

			var n int
			require.NoError(t, db.QueryRowContext(t.Context(),
				`SELECT COUNT(*) FROM github_app_known_installations`).Scan(&n))
			assert.Zero(t, n)
		})
	}
}

func TestStore_AddNewlyListedInstallations_LeavesAHiddenOneHidden(t *testing.T) {
	t.Parallel()

	store, _ := newTokenStore(t)
	require.NoError(t, store.SaveInstallation(t.Context(), settings.Installation{ID: 100}))
	_, err := store.SetInstallationHidden(t.Context(), 100, true)
	require.NoError(t, err)

	added, err := store.AddNewlyListedInstallations(t.Context(), []settings.Installation{{ID: 100}})

	require.NoError(t, err)
	assert.False(t, added)
	assert.Equal(t, []int64{100}, installationIDs(t, store))
}

func TestStore_AddNewlyListedInstallations_SavesASuspendedOneSuspended(t *testing.T) {
	t.Parallel()

	store, _ := newTokenStore(t)

	_, err := store.AddNewlyListedInstallations(t.Context(),
		[]settings.Installation{{ID: 100, Status: settings.InstallationSuspended}})

	require.NoError(t, err)
	rows, err := store.Installations(t.Context())
	require.NoError(t, err)
	require.Len(t, rows, 1)
	assert.Equal(t, settings.InstallationSuspended, rows[0].Status)
}
