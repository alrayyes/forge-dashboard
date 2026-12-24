package settings_test

import (
	"testing"
	"time"

	"github.com/alrayyes/forge-dashboard/internal/dashboard"
	"github.com/alrayyes/forge-dashboard/internal/settings"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

var (
	hiddenAlert  = settings.HiddenItem{Kind: settings.HiddenSecretAlert, Forge: "github", FullName: "demo-lab/portal", ID: "3"}
	hiddenRunner = settings.HiddenItem{Kind: settings.HiddenOfflineRunner, Forge: "github", FullName: "demo-lab/portal", ID: "7"}
)

func TestStore_HideNeedsYou_ReadsBackWithAndWithoutAnEnd(t *testing.T) {
	t.Parallel()
	store := newTestStore(t)
	now := time.Date(2026, 12, 20, 9, 0, 0, 0, time.UTC)

	require.NoError(t, store.HideNeedsYou(t.Context(), []settings.HiddenItem{hiddenAlert}, time.Time{}))
	require.NoError(t, store.HideNeedsYou(t.Context(), []settings.HiddenItem{hiddenRunner}, now.Add(time.Hour)))

	got, err := store.HiddenNeedsYou(t.Context(), now)

	require.NoError(t, err)
	require.Len(t, got, 2)
	assert.True(t, got[hiddenAlert].IsZero())
	assert.True(t, now.Add(time.Hour).Equal(got[hiddenRunner]))
}

func TestStore_HideNeedsYou_AHidePastItsEndIsDropped(t *testing.T) {
	t.Parallel()
	store := newTestStore(t)
	now := time.Date(2026, 12, 20, 9, 0, 0, 0, time.UTC)
	require.NoError(t, store.HideNeedsYou(t.Context(), []settings.HiddenItem{hiddenAlert}, now))

	got, err := store.HiddenNeedsYou(t.Context(), now)
	require.NoError(t, err)
	assert.Empty(t, got)

	earlier, err := store.HiddenNeedsYou(t.Context(), now.Add(-time.Hour))
	require.NoError(t, err)
	assert.Empty(t, earlier, "the row is gone, not only filtered out")
}

func TestStore_UnhideNeedsYou_IsSafeToRepeat(t *testing.T) {
	t.Parallel()
	store := newTestStore(t)
	require.NoError(t, store.HideNeedsYou(t.Context(), []settings.HiddenItem{hiddenAlert, hiddenRunner}, time.Time{}))

	require.NoError(t, store.UnhideNeedsYou(t.Context(), []settings.HiddenItem{hiddenAlert}))
	require.NoError(t, store.UnhideNeedsYou(t.Context(), []settings.HiddenItem{hiddenAlert}))

	got, err := store.HiddenNeedsYou(t.Context(), time.Now())
	require.NoError(t, err)
	assert.Len(t, got, 1)
	assert.Contains(t, got, hiddenRunner)
}

func accessItem() settings.HiddenItem {
	return settings.HiddenItem{Kind: settings.HiddenAccessChange, Forge: "github", FullName: "demo-lab/portal", ID: "k"}
}

func accessHidden(t *testing.T, store *settings.Store) bool {
	t.Helper()
	changes, err := store.AccessChanges(t.Context())
	require.NoError(t, err)
	require.Len(t, changes, 1)

	return changes[0].Hidden
}

func TestStore_HideNeedsYou_AnAccessChangeWithNoEndIsADismissal(t *testing.T) {
	t.Parallel()
	store := newTestStore(t)
	require.NoError(t, store.RecordAccessChange(t.Context(), accessKey("k", dashboard.AccessDeployKey, time.Now())))

	require.NoError(t, store.HideNeedsYou(t.Context(), []settings.HiddenItem{accessItem()}, time.Time{}))
	assert.True(t, accessHidden(t, store))

	require.NoError(t, store.RestoreAccessChange(t.Context(), "k"))
	assert.False(t, accessHidden(t, store))
}

func TestStore_HideNeedsYou_ATimedHideReplacesADismissal(t *testing.T) {
	t.Parallel()
	store := newTestStore(t)
	require.NoError(t, store.RecordAccessChange(t.Context(), accessKey("k", dashboard.AccessDeployKey, time.Now())))
	require.NoError(t, store.DismissAccessChange(t.Context(), "k"))

	require.NoError(t, store.HideNeedsYou(t.Context(), []settings.HiddenItem{accessItem()}, time.Now().Add(time.Hour)))

	assert.False(t, accessHidden(t, store), "the dismissal is gone, only the timed hide is left")
	got, err := store.HiddenNeedsYou(t.Context(), time.Now())
	require.NoError(t, err)
	assert.Contains(t, got, accessItem())
}

func TestStore_RestoreAccessChange_EndsATimedHide(t *testing.T) {
	t.Parallel()
	store := newTestStore(t)
	require.NoError(t, store.RecordAccessChange(t.Context(), accessKey("k", dashboard.AccessDeployKey, time.Now())))
	require.NoError(t, store.HideNeedsYou(t.Context(), []settings.HiddenItem{accessItem()}, time.Now().Add(time.Hour)))

	require.NoError(t, store.RestoreAccessChange(t.Context(), "k"))

	got, err := store.HiddenNeedsYou(t.Context(), time.Now())
	require.NoError(t, err)
	assert.Empty(t, got)
}

func TestStore_RemoveAccessChange_ForgetsItsHide(t *testing.T) {
	t.Parallel()
	store := newTestStore(t)
	require.NoError(t, store.RecordAccessChange(t.Context(), accessKey("k", dashboard.AccessDeployKey, time.Now())))
	require.NoError(t, store.HideNeedsYou(t.Context(), []settings.HiddenItem{accessItem()}, time.Now().Add(time.Hour)))

	require.NoError(t, store.RemoveAccessChange(t.Context(), "k"))

	got, err := store.HiddenNeedsYou(t.Context(), time.Now())
	require.NoError(t, err)
	assert.Empty(t, got)
}
