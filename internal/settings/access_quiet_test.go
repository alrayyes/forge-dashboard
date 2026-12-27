package settings_test

import (
	"testing"
	"time"

	"github.com/alrayyes/forge-dashboard/internal/dashboard"
	"github.com/alrayyes/forge-dashboard/internal/settings"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

const quietRepo = "demo-lab/infra"

func announced(store *settings.Store) *[]string {
	got := &[]string{}
	store.OnAccessChange(func(c dashboard.AccessChange) { *got = append(*got, c.ID) })

	return got
}

// readAccess is one pass of the watch over quietRepo, finding the key k.
func readAccess(t *testing.T, store *settings.Store, k string) {
	t.Helper()
	ctx := t.Context()
	prev, seen, err := store.AccessBaseline(ctx, dashboard.ForgeForgejo, quietRepo)
	require.NoError(t, err)
	diff := dashboard.DiffAccess(
		dashboard.Repo{Forge: dashboard.ForgeForgejo, FullName: quietRepo}, prev, seen,
		dashboard.RepoAccess{Keys: []dashboard.AccessKey{{ID: k, Title: "demo"}}},
		time.Date(2026, 12, 20, 9, 0, 0, 0, time.UTC))
	for _, c := range diff.New {
		require.NoError(t, store.RecordAccessChange(ctx, c))
	}
	require.NoError(t, store.SaveAccessBaseline(ctx, dashboard.ForgeForgejo, quietRepo, diff.Next))
}

func TestDisconnectForge_TheFirstAccessReadAfterReconnectingIsSilent(t *testing.T) {
	t.Parallel()
	store := newTestStore(t)
	got := announced(store)
	readAccess(t, store, "1")

	require.NoError(t, store.DisconnectForge(t.Context(), "forgejo"))
	readAccess(t, store, "2")

	assert.Empty(t, *got)
	changes, err := store.AccessChanges(t.Context())
	require.NoError(t, err)
	assert.Empty(t, changes)
}

func TestStore_ForgejoMovedToAnotherInstance_ItsFirstAccessReadIsSilent(t *testing.T) {
	t.Parallel()
	store, _ := newTokenStore(t)
	signIn(t, store, instanceA)
	got := announced(store)
	readAccess(t, store, "1")

	signIn(t, store, instanceB)
	readAccess(t, store, "2")

	assert.Empty(t, *got)
	changes, err := store.AccessChanges(t.Context())
	require.NoError(t, err)
	assert.Empty(t, changes)
}

func TestStore_TheFirstAccessReadAfterMutingIsListedButNotAnnounced(t *testing.T) {
	t.Parallel()
	store := newTestStore(t)
	got := announced(store)
	readAccess(t, store, "1")

	require.NoError(t, store.MuteAccessBaselines(t.Context()))
	readAccess(t, store, "2")

	assert.Empty(t, *got)
	changes, err := store.AccessChanges(t.Context())
	require.NoError(t, err)
	assert.Len(t, changes, 1)

	readAccess(t, store, "3")

	assert.Len(t, *got, 1)
}
