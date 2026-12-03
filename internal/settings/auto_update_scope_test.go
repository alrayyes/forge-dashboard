package settings_test

import (
	"testing"

	"github.com/alrayyes/forge-dashboard/internal/dashboard"
	"github.com/alrayyes/forge-dashboard/internal/settings"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

// A pass begun for the instance a user has since left must neither list nor
// forget what was saved on the new one, which can share its repositories' names.
func TestStore_AutoUpdateBranchScopedToAReplacedInstance_NeitherListsNorForgetsTheNewOnes(t *testing.T) {
	t.Parallel()
	store := newTestStore(t)
	ctx := t.Context()
	require.NoError(t, store.SaveForgejoLink(ctx, settings.ForgejoLink{Instance: "https://old.example.com", Account: "a"}))
	require.NoError(t, store.SaveForgejoLink(ctx, settings.ForgejoLink{Instance: "https://new.example.com", Account: "a"}))
	for _, forge := range []string{"forgejo", "github"} {
		require.NoError(t, store.EnableAutoUpdateBranch(ctx, forge, "me/a"))
		require.NoError(t, store.EnableRebaseBots(ctx, forge, "me/a"))
		require.NoError(t, store.SetPullRequestAutoUpdate(ctx, forge, "me/a", 7, true))
	}
	repo := settings.WebhookDeliveryKey("forgejo", "me/a")
	gitHubRepo := settings.WebhookDeliveryKey("github", "me/a")
	pr := settings.AutoMergeKey("forgejo", "me/a", 7)
	gitHubPR := settings.AutoMergeKey("github", "me/a", 7)

	stale := store.AutoUpdateBranchScopedTo(map[string]string{"forgejo": "https://old.example.com/"})
	repos, err := stale.AutoUpdateBranchRepos(ctx)
	require.NoError(t, err)
	assert.NotContains(t, repos, repo, "the new instance's repo is not the old pass's to update")
	assert.Contains(t, repos, gitHubRepo, "another forge's is untouched")
	bots, err := stale.(dashboard.RebaseBotsLister).RebaseBotsRepos(ctx)
	require.NoError(t, err)
	assert.NotContains(t, bots, repo)
	assert.Contains(t, bots, gitHubRepo)
	choices, err := stale.PullRequestAutoUpdates(ctx)
	require.NoError(t, err)
	assert.NotContains(t, choices, pr)
	assert.Contains(t, choices, gitHubPR)

	require.NoError(t, stale.ForgetPullRequestAutoUpdates(ctx, []string{pr}))
	all, err := store.PullRequestAutoUpdates(ctx)
	require.NoError(t, err)
	assert.Contains(t, all, pr, "and it is not the old pass's to forget")

	current := store.AutoUpdateBranchScopedTo(map[string]string{"forgejo": "https://NEW.example.com:443"})
	repos, err = current.AutoUpdateBranchRepos(ctx)
	require.NoError(t, err)
	assert.Contains(t, repos, repo)
	require.NoError(t, current.ForgetPullRequestAutoUpdates(ctx, []string{pr, gitHubPR}))
	all, err = store.PullRequestAutoUpdates(ctx)
	require.NoError(t, err)
	assert.NotContains(t, all, pr)
	assert.NotContains(t, all, gitHubPR)
}

// A database from before choice_instances has no instance on record, so a pass
// for a recorded instance can't claim what is saved.
func TestStore_AutoUpdateBranchScopedToWithNoRecordedInstance_ListsNothingOfThatForge(t *testing.T) {
	t.Parallel()
	store := newTestStore(t)
	ctx := t.Context()
	require.NoError(t, store.EnableAutoUpdateBranch(ctx, "forgejo", "me/a"))
	require.NoError(t, store.EnableAutoUpdateBranch(ctx, "github", "me/a"))

	scoped := store.AutoUpdateBranchScopedTo(map[string]string{"forgejo": "https://old.example.com"})
	repos, err := scoped.AutoUpdateBranchRepos(ctx)
	require.NoError(t, err)
	assert.NotContains(t, repos, settings.WebhookDeliveryKey("forgejo", "me/a"))
	assert.Contains(t, repos, settings.WebhookDeliveryKey("github", "me/a"))
}
