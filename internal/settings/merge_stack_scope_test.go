package settings_test

import (
	"testing"
	"time"

	"github.com/alrayyes/forge-dashboard/internal/dashboard"
	"github.com/alrayyes/forge-dashboard/internal/settings"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

var _ dashboard.MergeStackJobScoper = (*settings.Store)(nil)

// A runner begun for the instance a user has since left must neither list nor
// advance the jobs of the new one, whose pull requests can share their numbers.
func TestStore_MergeStackJobsScopedToAReplacedInstance_NeitherListsNorSavesTheNewOnes(t *testing.T) {
	t.Parallel()
	store := newTestStore(t)
	ctx := t.Context()
	require.NoError(t, store.SaveForgejoLink(ctx, settings.ForgejoLink{Instance: "https://old.example.com", Account: "a"}))
	require.NoError(t, store.SaveForgejoLink(ctx, settings.ForgejoLink{Instance: "https://new.example.com", Account: "a"}))
	now := time.Now().UTC()
	create := func(forge dashboard.Forge) dashboard.MergeStackJob {
		j, err := dashboard.NewMergeStackJob(forge, "me/a", "main", []int{1, 2}, now)
		require.NoError(t, err)
		j, err = store.CreateMergeStackJob(ctx, j)
		require.NoError(t, err)

		return j
	}
	onNew, onGitHub := create(dashboard.ForgeForgejo), create(dashboard.ForgeGitHub)

	stale := store.MergeStackJobsScopedTo(map[string]string{"forgejo": "https://old.example.com/"})
	got, err := stale.LiveMergeStackJobs(ctx)
	require.NoError(t, err)
	ids := []string{}
	for _, j := range got {
		ids = append(ids, j.ID)
	}
	assert.NotContains(t, ids, onNew.ID)
	assert.Contains(t, ids, onGitHub.ID)

	found, err := stale.SaveMergeStackJob(ctx, onNew)
	require.NoError(t, err)
	assert.False(t, found)

	current := store.MergeStackJobsScopedTo(map[string]string{"forgejo": "https://NEW.example.com:443"})
	got, err = current.LiveMergeStackJobs(ctx)
	require.NoError(t, err)
	assert.Len(t, got, 2)
	found, err = current.SaveMergeStackJob(ctx, onNew)
	require.NoError(t, err)
	assert.True(t, found)
}

// Jobs name pull requests of the old instance, whose numbers the new one can
// reuse, so a move of the instance drops the forge's jobs and leaves another's.
func TestStore_ForgejoMovedToAnotherInstance_ForgetsItsMergeStackJobsOnly(t *testing.T) {
	t.Parallel()
	store := newTestStore(t)
	ctx := t.Context()
	require.NoError(t, store.SaveForgejoLink(ctx, settings.ForgejoLink{Instance: instanceA, Account: "a"}))
	create := func(forge dashboard.Forge) dashboard.MergeStackJob {
		j, err := dashboard.NewMergeStackJob(forge, "me/a", "main", []int{1, 2}, time.Now().UTC())
		require.NoError(t, err)
		j, err = store.CreateMergeStackJob(ctx, j)
		require.NoError(t, err)

		return j
	}
	onForgejo, onGitHub := create(dashboard.ForgeForgejo), create(dashboard.ForgeGitHub)

	require.NoError(t, store.SaveForgejoLink(ctx, settings.ForgejoLink{Instance: instanceB, Account: "a"}))

	_, forgejoKept, err := store.MergeStackJob(ctx, onForgejo.ID)
	require.NoError(t, err)
	_, githubKept, err := store.MergeStackJob(ctx, onGitHub.ID)
	require.NoError(t, err)
	assert.False(t, forgejoKept)
	assert.True(t, githubKept)
}
