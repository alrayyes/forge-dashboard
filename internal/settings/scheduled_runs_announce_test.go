package settings_test

import (
	"testing"
	"time"

	"github.com/alrayyes/forge-dashboard/internal/dashboard"
	"github.com/alrayyes/forge-dashboard/internal/push"
	"github.com/alrayyes/forge-dashboard/internal/settings"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

func claim(t *testing.T, store *settings.Store) (dashboard.ScheduledRun, bool) {
	t.Helper()
	run, ok, err := store.ClaimScheduledFailure(t.Context(), dashboard.ForgeGitHub, "demo-lab/portal", "nightly.yml")
	require.NoError(t, err)

	return run, ok
}

func TestStore_ClaimScheduledFailure_AnswersOncePerStreak(t *testing.T) {
	t.Parallel()

	at := time.Date(2026, 12, 20, 2, 0, 0, 0, time.UTC)
	day := func(n int) time.Time { return at.AddDate(0, 0, n) }
	store := newTestStore(t)

	_, ok := claim(t, store)
	assert.False(t, ok, "nothing kept")

	recordScheduled(t, store, scheduledRun(1, true, day(0)))
	run, ok := claim(t, store)
	require.True(t, ok)
	assert.Equal(t, day(0), run.FailingSince)
	assert.Equal(t, "nightly.yml", run.Workflow)
	_, ok = claim(t, store)
	assert.False(t, ok, "told already")

	recordScheduled(t, store, scheduledRun(2, true, day(1)))
	_, ok = claim(t, store)
	assert.False(t, ok, "the next failure of the streak")

	recordScheduled(t, store, scheduledRun(3, false, day(2)))
	_, ok = claim(t, store)
	assert.False(t, ok, "a pass is no failure")

	recordScheduled(t, store, scheduledRun(4, true, day(3)))
	run, ok = claim(t, store)
	require.True(t, ok, "a new streak")
	assert.Equal(t, day(3), run.FailingSince)
}

// A failure kept from before notices were remembered is not news.
func TestStore_ScheduledRuns_AFailureKeptFromBeforeNoticesIsNotClaimed(t *testing.T) {
	t.Parallel()

	db := openMigratedDB(t)
	cipher, err := settings.NewCipher(randomKey(t))
	require.NoError(t, err)
	store := settings.NewStore(db, cipher)
	require.NoError(t, store.Init(t.Context()))
	recordScheduled(t, store, scheduledRun(1, true, time.Date(2026, 12, 20, 2, 0, 0, 0, time.UTC)))
	_, err = db.ExecContext(t.Context(), "ALTER TABLE scheduled_runs DROP COLUMN announced")
	require.NoError(t, err)

	require.NoError(t, store.Init(t.Context()))

	_, ok := claim(t, store)
	assert.False(t, ok)
}

// Choices saved before a kind existed leave that kind at its default.
func TestStore_PushPreferences_AKindAddedLaterTakesItsDefault(t *testing.T) {
	t.Parallel()

	db := openMigratedDB(t)
	cipher, err := settings.NewCipher(randomKey(t))
	require.NoError(t, err)
	store := settings.NewStore(db, cipher)
	require.NoError(t, store.Init(t.Context()))
	require.NoError(t, store.SavePushPreferences(t.Context(), push.Preferences{BranchRed: true}))
	_, err = db.ExecContext(t.Context(), `UPDATE push_preferences SET choices = '{"branchRed":false}'`)
	require.NoError(t, err)

	got, ok, err := store.PushPreferences(t.Context())

	require.NoError(t, err)
	require.True(t, ok)
	assert.False(t, got.BranchRed)
	assert.True(t, got.ScheduledRunFailed)
}
