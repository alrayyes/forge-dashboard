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

	_, ok, err := store.AccessBaseline(t.Context(), dashboard.ForgeForgejo, "demo-lab/infra")

	require.NoError(t, err)
	assert.False(t, ok)
}

func TestStore_AccessBaseline_ReadsBackWhatWasSaved(t *testing.T) {
	t.Parallel()
	store := newTestStore(t)
	want := dashboard.AccessBaseline{Visibility: dashboard.VisibilityPrivate, Keys: []string{"7", "8"}, Collaborators: []string{"demo-friend"}}
	require.NoError(t, store.SaveAccessBaseline(t.Context(), dashboard.ForgeForgejo, "demo-lab/infra", want))

	got, ok, err := store.AccessBaseline(t.Context(), dashboard.ForgeForgejo, "demo-lab/infra")

	require.NoError(t, err)
	assert.True(t, ok)
	assert.Equal(t, dashboard.VisibilityPrivate, got.Visibility)
	assert.ElementsMatch(t, want.Keys, got.Keys)
	assert.Equal(t, want.Collaborators, got.Collaborators)
}

func TestStore_AccessBaseline_SavingReplacesTheLastOne(t *testing.T) {
	t.Parallel()
	store := newTestStore(t)
	require.NoError(t, store.SaveAccessBaseline(t.Context(), dashboard.ForgeForgejo, "demo-lab/infra", dashboard.AccessBaseline{Keys: []string{"7"}, Collaborators: []string{"a"}}))
	require.NoError(t, store.SaveAccessBaseline(t.Context(), dashboard.ForgeForgejo, "demo-lab/infra", dashboard.AccessBaseline{Keys: []string{"9"}}))

	got, _, err := store.AccessBaseline(t.Context(), dashboard.ForgeForgejo, "demo-lab/infra")

	require.NoError(t, err)
	assert.Equal(t, []string{"9"}, got.Keys)
	assert.Empty(t, got.Collaborators)
}

func TestStore_AccessBaseline_AnEmptyOneStillCountsAsSaved(t *testing.T) {
	t.Parallel()
	store := newTestStore(t)
	require.NoError(t, store.SaveAccessBaseline(t.Context(), dashboard.ForgeForgejo, "demo-lab/infra", dashboard.AccessBaseline{}))

	_, ok, err := store.AccessBaseline(t.Context(), dashboard.ForgeForgejo, "demo-lab/infra")

	require.NoError(t, err)
	assert.True(t, ok)
}

func TestStore_AccessBaseline_IsPerRepository(t *testing.T) {
	t.Parallel()
	store := newTestStore(t)
	require.NoError(t, store.SaveAccessBaseline(t.Context(), dashboard.ForgeForgejo, "demo-lab/infra", dashboard.AccessBaseline{Keys: []string{"7"}}))

	_, ok, err := store.AccessBaseline(t.Context(), dashboard.ForgeForgejo, "demo-lab/other")

	require.NoError(t, err)
	assert.False(t, ok)
}
