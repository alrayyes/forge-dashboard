package settings_test

import (
	"testing"

	"github.com/alrayyes/forge-dashboard/internal/dashboard"
	"github.com/alrayyes/forge-dashboard/internal/settings"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

func withRefs(r dashboard.PublishedRelease, numbers ...int) dashboard.PublishedRelease {
	for _, n := range numbers {
		r.Refs = append(r.Refs, dashboard.IssueRef{Repo: "o/r", Number: n})
	}

	return r
}

func storedRefNumbers(t *testing.T, store *settings.Store) []int {
	t.Helper()

	releases, err := store.Releases(t.Context())
	require.NoError(t, err)
	require.Len(t, releases, 1)
	var out []int
	for _, ref := range releases[0].Refs {
		out = append(out, ref.Number)
	}

	return out
}

func TestReleases_AReadKeepsWhatTheNotesReference(t *testing.T) {
	t.Parallel()
	store := newTestStore(t)

	readReleasesInto(t, store, withRefs(storedRelease(1, "v1"), 12, 34))

	assert.Equal(t, []int{12, 34}, storedRefNumbers(t, store))
}

func TestReleases_ADeliveryReplacesWhatTheNotesReference(t *testing.T) {
	t.Parallel()
	store := newTestStore(t)
	readReleasesInto(t, store, withRefs(storedRelease(1, "v1"), 12))

	require.NoError(t, store.ApplyReleaseDelivery(t.Context(), withRefs(storedRelease(1, "v1"), 12, 40), false, releaseReadAt))

	assert.Equal(t, []int{12, 40}, storedRefNumbers(t, store))
}

// A database made before references were kept holds releases without them, and
// only a new read can bring them, so every repository reads again.
func TestInit_ADatabaseWithoutReferencesReadsEveryRepositoryAgain(t *testing.T) {
	t.Parallel()
	db := openMigratedDB(t)
	cipher, err := settings.NewCipher(randomKey(t))
	require.NoError(t, err)
	store := settings.NewStore(db, cipher)
	require.NoError(t, store.Init(t.Context()))
	readReleasesInto(t, store, storedRelease(1, "v1"))
	_, err = db.ExecContext(t.Context(), "ALTER TABLE releases DROP COLUMN refs")
	require.NoError(t, err)

	require.NoError(t, store.Init(t.Context()))

	reads, err := store.ReleaseReads(t.Context())
	require.NoError(t, err)
	require.Len(t, reads, 1)
	assert.True(t, reads[0].ReadAt.IsZero())
}

func TestInit_ADatabaseWithReferencesKeepsItsReads(t *testing.T) {
	t.Parallel()
	store := newTestStore(t)
	readReleasesInto(t, store, storedRelease(1, "v1"))

	require.NoError(t, store.Init(t.Context()))

	reads, err := store.ReleaseReads(t.Context())
	require.NoError(t, err)
	require.Len(t, reads, 1)
	assert.False(t, reads[0].ReadAt.IsZero())
}
