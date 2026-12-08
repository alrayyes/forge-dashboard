package settings_test

import (
	"testing"
	"time"

	"github.com/alrayyes/forge-dashboard/internal/dashboard"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

func TestStore_FactCount_RoundTripsAndReplacesByForgeCredentialAndKind(t *testing.T) {
	t.Parallel()
	store := newTestStore(t)
	count := dashboard.FactCount{
		Kind: "push", Rule: 2, Agreed: 3, Differed: 1, Fields: map[string]int{"commit": 1},
		Since: time.Date(2026, 1, 2, 3, 4, 5, 0, time.UTC),
	}
	require.NoError(t, store.SaveFactCount(t.Context(), dashboard.ForgeGitHub, "token:a", count))
	count.Agreed = 4
	require.NoError(t, store.SaveFactCount(t.Context(), dashboard.ForgeGitHub, "token:a", count))

	got, err := store.LoadFactCounts(t.Context(), dashboard.ForgeGitHub, "token:a")
	require.NoError(t, err)
	assert.Equal(t, []dashboard.FactCount{count}, got)

	other, err := store.LoadFactCounts(t.Context(), dashboard.ForgeGitHub, "token:b")
	require.NoError(t, err)
	assert.Empty(t, other)
}

func TestStore_FactCount_DisconnectingAForgeDeletesOnlyItsCounts(t *testing.T) {
	t.Parallel()
	store := newTestStore(t)
	for _, forge := range []dashboard.Forge{dashboard.ForgeGitHub, dashboard.ForgeForgejo} {
		require.NoError(t, store.SaveFactCount(t.Context(), forge, "c", dashboard.FactCount{Kind: "push", Agreed: 1}))
	}

	require.NoError(t, store.DisconnectForge(t.Context(), "github"))

	gone, err := store.LoadFactCounts(t.Context(), dashboard.ForgeGitHub, "c")
	require.NoError(t, err)
	assert.Empty(t, gone)
	kept, err := store.LoadFactCounts(t.Context(), dashboard.ForgeForgejo, "c")
	require.NoError(t, err)
	assert.Len(t, kept, 1)
}
