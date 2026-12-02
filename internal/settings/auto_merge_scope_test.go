package settings_test

import (
	"testing"

	"github.com/alrayyes/forge-dashboard/internal/settings"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

// A pass begun for the instance a user has since left must neither see nor
// clear what was armed on the new one, which can share its repositories' names.
func TestStore_AutoMergeScopedToAReplacedInstance_NeitherReadsNorClearsTheNewOnes(t *testing.T) {
	t.Parallel()
	store := newTestStore(t)
	ctx := t.Context()
	require.NoError(t, store.SaveForgejoLink(ctx, settings.ForgejoLink{Instance: "https://old.example.com", Account: "a"}))
	require.NoError(t, store.SaveForgejoLink(ctx, settings.ForgejoLink{Instance: "https://new.example.com", Account: "a"}))
	require.NoError(t, store.ArmAutoMerge(ctx, "forgejo", "me/a", 7))
	require.NoError(t, store.ArmAutoMerge(ctx, "github", "me/a", 8))

	stale := store.AutoMergeScopedTo(map[string]string{"forgejo": "https://old.example.com/"})
	got, err := stale.AutoMergeIntents(ctx)
	require.NoError(t, err)
	assert.NotContains(t, got, settings.AutoMergeKey("forgejo", "me/a", 7), "the new instance's choice is not the old pass's to act on")
	assert.Contains(t, got, settings.AutoMergeKey("github", "me/a", 8), "another forge's is untouched")

	require.NoError(t, stale.CancelAutoMerge(ctx, "forgejo", "me/a", 7))
	all, err := store.AutoMergeIntents(ctx)
	require.NoError(t, err)
	assert.Contains(t, all, settings.AutoMergeKey("forgejo", "me/a", 7), "and it is not the old pass's to clear")

	current := store.AutoMergeScopedTo(map[string]string{"forgejo": "https://NEW.example.com:443"})
	got, err = current.AutoMergeIntents(ctx)
	require.NoError(t, err)
	assert.Contains(t, got, settings.AutoMergeKey("forgejo", "me/a", 7))
	require.NoError(t, current.CancelAutoMerge(ctx, "forgejo", "me/a", 7))
	all, err = store.AutoMergeIntents(ctx)
	require.NoError(t, err)
	assert.NotContains(t, all, settings.AutoMergeKey("forgejo", "me/a", 7))
}
