package settings_test

import (
	"testing"

	"github.com/alrayyes/forge-dashboard/internal/dashboard"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

func TestStore_AccessBaseline_IsAbsentUntilSaved(t *testing.T) {
	t.Parallel()
	store := newTestStore(t)

	_, ok, err := store.AccessBaseline(t.Context(), dashboard.ForgeForgejo, "o/r")

	require.NoError(t, err)
	assert.False(t, ok)
}

func TestStore_AccessBaseline_RoundTripsAndOverwrites(t *testing.T) {
	t.Parallel()
	store := newTestStore(t)
	first := dashboard.AccessBaseline{Visibility: dashboard.VisibilityPrivate, KeyIDs: []string{"1", "2"}, Collaborators: []string{"alice"}}
	require.NoError(t, store.SaveAccessBaseline(t.Context(), dashboard.ForgeForgejo, "o/r", first))

	got, ok, err := store.AccessBaseline(t.Context(), dashboard.ForgeForgejo, "o/r")
	require.NoError(t, err)
	require.True(t, ok)
	assert.Equal(t, first, got)

	second := dashboard.AccessBaseline{Visibility: dashboard.VisibilityPublic}
	require.NoError(t, store.SaveAccessBaseline(t.Context(), dashboard.ForgeForgejo, "o/r", second))
	got, _, err = store.AccessBaseline(t.Context(), dashboard.ForgeForgejo, "o/r")
	require.NoError(t, err)
	assert.Equal(t, dashboard.VisibilityPublic, got.Visibility)
	assert.Empty(t, got.KeyIDs)
	assert.Empty(t, got.Collaborators)
}

func TestStore_AccessBaseline_IsPerForgeAndRepository(t *testing.T) {
	t.Parallel()
	store := newTestStore(t)
	require.NoError(t, store.SaveAccessBaseline(t.Context(), dashboard.ForgeForgejo, "o/r", dashboard.AccessBaseline{KeyIDs: []string{"1"}}))

	_, other, err := store.AccessBaseline(t.Context(), dashboard.ForgeForgejo, "o/other")
	require.NoError(t, err)
	_, wrongForge, err := store.AccessBaseline(t.Context(), dashboard.ForgeGitHub, "o/r")
	require.NoError(t, err)

	assert.False(t, other)
	assert.False(t, wrongForge)
}

func TestStore_PruneAccessChanges_AlsoDropsTheBaselinesOfRepositoriesTheForgeNoLongerLists(t *testing.T) {
	t.Parallel()
	store := newTestStore(t)
	for _, repo := range []string{"o/kept", "o/gone"} {
		require.NoError(t, store.SaveAccessBaseline(t.Context(), dashboard.ForgeGitHub, repo, dashboard.AccessBaseline{KeyIDs: []string{"1"}}))
	}

	_, err := store.PruneAccessChanges(t.Context(), tracked("O/Kept"), pruneNow)
	require.NoError(t, err)

	_, kept, _ := store.AccessBaseline(t.Context(), dashboard.ForgeGitHub, "o/kept")
	_, gone, _ := store.AccessBaseline(t.Context(), dashboard.ForgeGitHub, "o/gone")
	assert.True(t, kept)
	assert.False(t, gone)
}
