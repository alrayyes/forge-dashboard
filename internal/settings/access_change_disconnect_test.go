package settings_test

import (
	"testing"
	"time"

	"github.com/alrayyes/forge-dashboard/internal/dashboard"
	"github.com/alrayyes/forge-dashboard/internal/settings"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

// recordLines stores a listed, a dismissed and a hidden-for-a-while Forgejo
// line, and one of GitHub's.
func recordLines(t *testing.T, store *settings.Store) {
	t.Helper()
	ctx := t.Context()
	for _, id := range []string{"listed", "dismissed", "hidden", "github"} {
		c := accessKey(id, dashboard.AccessDeployKey, time.Now())
		if id != "github" {
			c.Forge = dashboard.ForgeForgejo
		}
		require.NoError(t, store.RecordAccessChange(ctx, c))
	}
	require.NoError(t, store.DismissAccessChange(ctx, "dismissed"))
	require.NoError(t, store.HideNeedsYou(ctx, []settings.HiddenItem{
		{Forge: "forgejo", FullName: "demo-lab/portal", Kind: settings.HiddenAccessChange, ID: "hidden"},
	}, time.Now().Add(time.Hour)))
}

func accessLineIDs(t *testing.T, store *settings.Store) []string {
	t.Helper()
	changes, err := store.AccessChanges(t.Context())
	require.NoError(t, err)
	ids := []string{}
	for _, c := range changes {
		ids = append(ids, c.ID)
	}

	return ids
}

func assertOnlyGitHubLinesLeft(t *testing.T, store *settings.Store) {
	t.Helper()
	assert.Equal(t, []string{"github"}, accessLineIDs(t, store))
	hidden, err := store.HiddenNeedsYou(t.Context(), time.Now())
	require.NoError(t, err)
	assert.Empty(t, hidden)
}

func TestDisconnectForge_ForgetsForgejosAccessLinesAndKeepsGitHubs(t *testing.T) {
	t.Parallel()
	store := newTestStore(t)
	recordLines(t, store)

	require.NoError(t, store.DisconnectForge(t.Context(), "forgejo"))

	assertOnlyGitHubLinesLeft(t, store)
}

func TestDisconnectForge_OfGitHub_KeepsForgejosAccessLines(t *testing.T) {
	t.Parallel()
	store := newTestStore(t)
	recordLines(t, store)

	require.NoError(t, store.DisconnectForge(t.Context(), "github"))

	assert.ElementsMatch(t, []string{"listed", "dismissed", "hidden", "github"}, accessLineIDs(t, store))
}

func TestStore_ForgejoMovedToAnotherInstance_ForgetsItsAccessLines(t *testing.T) {
	t.Parallel()
	store, _ := newTokenStore(t)
	signIn(t, store, instanceA)
	recordLines(t, store)

	signIn(t, store, instanceB)

	assertOnlyGitHubLinesLeft(t, store)
}

func TestStore_ForgejoSameInstanceAgain_KeepsItsAccessLines(t *testing.T) {
	t.Parallel()
	store, _ := newTokenStore(t)
	signIn(t, store, instanceA)
	recordLines(t, store)

	signIn(t, store, instanceA)

	assert.Len(t, accessLineIDs(t, store), 4)
}
