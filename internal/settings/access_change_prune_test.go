package settings_test

import (
	"testing"
	"time"

	"github.com/alrayyes/forge-dashboard/internal/dashboard"
	"github.com/alrayyes/forge-dashboard/internal/settings"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

var pruneNow = time.Date(2026, 12, 21, 9, 0, 0, 0, time.UTC)

func recordAccessFor(t *testing.T, store *settings.Store, id, repo string, at time.Time) {
	t.Helper()
	c := accessKey(id, dashboard.AccessDeployKey, at)
	c.Repo = repo
	require.NoError(t, store.RecordAccessChange(t.Context(), c))
}

func tracked(names ...string) []dashboard.Repo {
	out := make([]dashboard.Repo, 0, len(names))
	for _, n := range names {
		out = append(out, dashboard.Repo{Forge: dashboard.ForgeGitHub, FullName: n})
	}

	return out
}

func listedIDs(t *testing.T, store *settings.Store) []string {
	t.Helper()
	got, err := store.AccessChanges(t.Context())
	require.NoError(t, err)
	ids := make([]string, 0, len(got))
	for _, c := range got {
		if !c.Hidden {
			ids = append(ids, c.ID)
		}
	}

	return ids
}

func TestStore_PruneAccessChanges_DeletesRowsOfARepositoryNoLongerTracked(t *testing.T) {
	t.Parallel()
	store := newTestStore(t)
	recordAccessFor(t, store, "kept", "demo-lab/portal", pruneNow.Add(-time.Hour))
	recordAccessFor(t, store, "gone", "demo-lab/retired", pruneNow.Add(-time.Hour))
	require.NoError(t, store.DismissAccessChange(t.Context(), "gone"))

	pruned, err := store.PruneAccessChanges(t.Context(), tracked("demo-lab/portal", "demo-lab/other"), pruneNow.Add(-dashboard.AccessChangeRetention))

	require.NoError(t, err)
	assert.Equal(t, dashboard.AccessChangesPruned{Gone: 1}, pruned)
	assert.Equal(t, []string{"kept"}, listedIDs(t, store))
	require.NoError(t, store.RestoreAccessChange(t.Context(), "kept"))
	require.ErrorIs(t, store.RestoreAccessChange(t.Context(), "gone"), settings.ErrNotFound, "a dismissed row of a gone repository is deleted too")
}

func TestStore_PruneAccessChanges_KeepsADismissedRowOfATrackedRepositoryDismissed(t *testing.T) {
	t.Parallel()
	store := newTestStore(t)
	change := accessKey("k", dashboard.AccessDeployKey, pruneNow.Add(-time.Hour))
	require.NoError(t, store.RecordAccessChange(t.Context(), change))
	require.NoError(t, store.DismissAccessChange(t.Context(), "k"))

	pruned, err := store.PruneAccessChanges(t.Context(), tracked("demo-lab/portal"), pruneNow.Add(-dashboard.AccessChangeRetention))
	require.NoError(t, err)
	require.NoError(t, store.RecordAccessChange(t.Context(), change))

	assert.Zero(t, pruned)
	assert.Empty(t, listedIDs(t, store), "the redelivery doesn't bring the line back")
}

func TestStore_PruneAccessChanges_DeletesRowsOlderThanTheLimitWhateverTheRepository(t *testing.T) {
	t.Parallel()
	store := newTestStore(t)
	recordAccessFor(t, store, "old", "demo-lab/portal", pruneNow.Add(-dashboard.AccessChangeRetention-time.Hour))
	recordAccessFor(t, store, "new", "demo-lab/portal", pruneNow.Add(-dashboard.AccessChangeRetention+time.Hour))
	require.NoError(t, store.DismissAccessChange(t.Context(), "old"))

	pruned, err := store.PruneAccessChanges(t.Context(), tracked("demo-lab/portal"), pruneNow.Add(-dashboard.AccessChangeRetention))

	require.NoError(t, err)
	assert.Equal(t, dashboard.AccessChangesPruned{Aged: 1}, pruned)
	assert.Equal(t, []string{"new"}, listedIDs(t, store))
}

func TestStore_PruneAccessChanges_WithNoTrackedRepositoriesKeepsTheRowsByRepository(t *testing.T) {
	t.Parallel()
	store := newTestStore(t)
	recordAccessFor(t, store, "k", "demo-lab/portal", pruneNow.Add(-time.Hour))

	pruned, err := store.PruneAccessChanges(t.Context(), nil, pruneNow.Add(-dashboard.AccessChangeRetention))

	require.NoError(t, err)
	assert.Zero(t, pruned, "an empty list is a failed read as likely as an empty account")
	assert.Equal(t, []string{"k"}, listedIDs(t, store))
}

func TestStore_PruneAccessChanges_LeavesAForgeWithNoTrackedRepositoryAlone(t *testing.T) {
	t.Parallel()
	store := newTestStore(t)
	other := accessKey("f", dashboard.AccessCollaborator, pruneNow.Add(-time.Hour))
	other.Forge = dashboard.ForgeForgejo
	require.NoError(t, store.RecordAccessChange(t.Context(), other))

	pruned, err := store.PruneAccessChanges(t.Context(), tracked("demo-lab/portal"), pruneNow.Add(-dashboard.AccessChangeRetention))

	require.NoError(t, err)
	assert.Zero(t, pruned, "the forge wasn't listed, so none of its rows is known to be gone")
	assert.Equal(t, []string{"f"}, listedIDs(t, store))
}

func TestStore_PruneAccessChanges_MatchesRepositoryNamesWithoutRegardToCase(t *testing.T) {
	t.Parallel()
	store := newTestStore(t)
	recordAccessFor(t, store, "k", "Demo-Lab/Portal", pruneNow.Add(-time.Hour))

	pruned, err := store.PruneAccessChanges(t.Context(), tracked("demo-lab/portal"), pruneNow.Add(-dashboard.AccessChangeRetention))

	require.NoError(t, err)
	assert.Zero(t, pruned)
}
