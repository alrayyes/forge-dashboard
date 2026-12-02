package settings_test

import (
	"testing"
	"time"

	"github.com/alrayyes/forge-dashboard/internal/dashboard"
	"github.com/alrayyes/forge-dashboard/internal/settings"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

// A queue runner begun for the instance a user has since left must neither
// list nor settle what was queued on the new one, which can share its
// repositories' names.
func TestStore_QueuedActionsScopedToAReplacedInstance_NeitherListsNorSettlesTheNewOnes(t *testing.T) {
	t.Parallel()
	store := newTestStore(t)
	ctx := t.Context()
	require.NoError(t, store.SaveForgejoLink(ctx, settings.ForgejoLink{Instance: "https://old.example.com", Account: "a"}))
	require.NoError(t, store.SaveForgejoLink(ctx, settings.ForgejoLink{Instance: "https://new.example.com", Account: "a"}))
	now := time.Now().UTC()
	queue := func(forge dashboard.Forge) dashboard.QueuedAction {
		q, _, err := store.EnqueueQueuedAction(ctx, dashboard.QueuedAction{Action: dashboard.ActionName("update-branch"), Forge: forge, Repo: "me/a", Number: 7, RunAt: now, CreatedAt: now})
		require.NoError(t, err)

		return q
	}
	onNew, onGitHub := queue(dashboard.ForgeForgejo), queue(dashboard.ForgeGitHub)

	stale := store.QueuedActionsScopedTo(map[string]string{"forgejo": "https://old.example.com/"})
	got, err := stale.QueuedActions(ctx)
	require.NoError(t, err)
	ids := []string{}
	for _, q := range got {
		ids = append(ids, q.ID)
	}
	assert.NotContains(t, ids, onNew.ID, "the new instance's action is not the old runner's to act on")
	assert.Contains(t, ids, onGitHub.ID, "another forge's is untouched")

	onNew.Status = dashboard.QueuedFailed
	found, err := stale.UpdateQueuedAction(ctx, onNew)
	require.NoError(t, err)
	assert.False(t, found, "and it is not the old runner's to settle")

	current := store.QueuedActionsScopedTo(map[string]string{"forgejo": "https://NEW.example.com:443"})
	got, err = current.QueuedActions(ctx)
	require.NoError(t, err)
	assert.Len(t, got, 2)
	found, err = current.UpdateQueuedAction(ctx, onNew)
	require.NoError(t, err)
	assert.True(t, found)
}
