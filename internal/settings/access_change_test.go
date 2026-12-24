package settings_test

import (
	"testing"
	"time"

	"github.com/alrayyes/forge-dashboard/internal/dashboard"
	"github.com/alrayyes/forge-dashboard/internal/settings"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

func accessKey(id string, kind dashboard.AccessChangeKind, at time.Time) dashboard.AccessChange {
	return dashboard.AccessChange{
		ID: id, Forge: dashboard.ForgeGitHub, Repo: "demo-lab/portal", Kind: kind, Subject: "build-server", CanWrite: true,
		At: at, URL: "https://github.com/demo-lab/portal/settings/keys",
	}
}

func TestStore_AccessChanges_ListedInBoardOrder(t *testing.T) {
	t.Parallel()
	store := newTestStore(t)
	at := time.Date(2026, 12, 20, 9, 0, 0, 0, time.UTC)
	require.NoError(t, store.RecordAccessChange(t.Context(), accessKey("c", dashboard.AccessCollaborator, at)))
	require.NoError(t, store.RecordAccessChange(t.Context(), accessKey("p", dashboard.AccessPublic, at)))

	got, err := store.AccessChanges(t.Context())

	require.NoError(t, err)
	require.Len(t, got, 2)
	assert.Equal(t, "p", got[0].ID)
	assert.True(t, got[1].CanWrite)
	assert.Equal(t, "build-server", got[1].Subject)
	assert.True(t, at.Equal(got[1].At))
}

func TestStore_AccessChanges_NoneRecorded_IsEmptyNotNil(t *testing.T) {
	t.Parallel()

	got, err := newTestStore(t).AccessChanges(t.Context())

	require.NoError(t, err)
	assert.NotNil(t, got)
	assert.Empty(t, got)
}

func TestStore_DismissAccessChange_MarksItHiddenUntilRestored(t *testing.T) {
	t.Parallel()
	store := newTestStore(t)
	require.NoError(t, store.RecordAccessChange(t.Context(), accessKey("k", dashboard.AccessDeployKey, time.Now())))

	require.NoError(t, store.DismissAccessChange(t.Context(), "k"))
	gone, err := store.AccessChanges(t.Context())
	require.NoError(t, err)
	require.Len(t, gone, 1)
	assert.True(t, gone[0].Hidden)

	require.NoError(t, store.RestoreAccessChange(t.Context(), "k"))
	back, err := store.AccessChanges(t.Context())
	require.NoError(t, err)
	assert.Len(t, back, 1)
}

func TestStore_RecordAccessChange_AgainDoesNotBringBackADismissedOne(t *testing.T) {
	t.Parallel()
	store := newTestStore(t)
	change := accessKey("k", dashboard.AccessDeployKey, time.Now())
	require.NoError(t, store.RecordAccessChange(t.Context(), change))
	require.NoError(t, store.DismissAccessChange(t.Context(), "k"))

	require.NoError(t, store.RecordAccessChange(t.Context(), change))

	got, err := store.AccessChanges(t.Context())
	require.NoError(t, err)
	require.Len(t, got, 1)
	assert.True(t, got[0].Hidden)
}

func TestStore_RemoveAccessChange_ForgetsItSoAReturnShowsAgain(t *testing.T) {
	t.Parallel()
	store := newTestStore(t)
	change := accessKey("c", dashboard.AccessCollaborator, time.Now())
	require.NoError(t, store.RecordAccessChange(t.Context(), change))
	require.NoError(t, store.DismissAccessChange(t.Context(), "c"))

	require.NoError(t, store.RemoveAccessChange(t.Context(), "c"))
	require.NoError(t, store.RecordAccessChange(t.Context(), change))

	got, err := store.AccessChanges(t.Context())
	require.NoError(t, err)
	assert.Len(t, got, 1)
}

func TestStore_DismissAccessChange_UnknownIDIsNotFound(t *testing.T) {
	t.Parallel()

	err := newTestStore(t).DismissAccessChange(t.Context(), "nope")

	require.ErrorIs(t, err, settings.ErrNotFound)
}
