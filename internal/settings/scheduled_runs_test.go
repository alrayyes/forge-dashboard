package settings_test

import (
	"testing"
	"time"

	"github.com/alrayyes/forge-dashboard/internal/dashboard"
	"github.com/alrayyes/forge-dashboard/internal/settings"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

func scheduledRun(id int64, failed bool, at time.Time) dashboard.ScheduledRun {
	return dashboard.ScheduledRun{
		Forge: dashboard.ForgeGitHub, Repo: "demo-lab/portal", Workflow: "nightly.yml", RunID: id, Failed: failed,
		URL: "https://github.com/demo-lab/portal/actions/runs/1", Commit: "abc", FinishedAt: at,
	}
}

func recordScheduled(t *testing.T, store *settings.Store, runs ...dashboard.ScheduledRun) []dashboard.ScheduledRun {
	t.Helper()
	for _, r := range runs {
		require.NoError(t, store.RecordScheduledRun(t.Context(), r))
	}
	got, err := store.FailedScheduledRuns(t.Context())
	require.NoError(t, err)

	return got
}

func TestStore_ScheduledRuns_KeepTheNewestOfAWorkflow(t *testing.T) {
	t.Parallel()

	at := time.Date(2026, 12, 20, 2, 0, 0, 0, time.UTC)
	later := at.Add(time.Hour)

	t.Run("a later success clears the failure", func(t *testing.T) {
		t.Parallel()
		assert.Empty(t, recordScheduled(t, newTestStore(t), scheduledRun(1, true, at), scheduledRun(2, false, later)))
	})
	t.Run("an older run heard late changes nothing", func(t *testing.T) {
		t.Parallel()
		got := recordScheduled(t, newTestStore(t), scheduledRun(2, true, later), scheduledRun(1, false, at))
		require.Len(t, got, 1)
		assert.Equal(t, int64(2), got[0].RunID)
	})
	t.Run("a rerun of the same run that passes clears it", func(t *testing.T) {
		t.Parallel()
		assert.Empty(t, recordScheduled(t, newTestStore(t), scheduledRun(1, true, at), scheduledRun(1, false, later)))
	})
	t.Run("an earlier attempt heard late changes nothing", func(t *testing.T) {
		t.Parallel()
		assert.Empty(t, recordScheduled(t, newTestStore(t), scheduledRun(1, false, later), scheduledRun(1, true, at)))
	})
	t.Run("each workflow is its own", func(t *testing.T) {
		t.Parallel()
		weekly := scheduledRun(3, false, later)
		weekly.Workflow = "weekly.yml"
		got := recordScheduled(t, newTestStore(t), scheduledRun(1, true, at), weekly)
		require.Len(t, got, 1)
		assert.Equal(t, "nightly.yml", got[0].Workflow)
		assert.True(t, got[0].FinishedAt.Equal(at))
	})
}

// A streak of failures is dated from the first one since a run passed, which is
// what a hide of it is keyed to.
func TestStore_ScheduledRuns_DateAStreakFromItsFirstFailure(t *testing.T) {
	t.Parallel()

	at := time.Date(2026, 12, 20, 2, 0, 0, 0, time.UTC)
	day := func(n int) time.Time { return at.AddDate(0, 0, n) }
	since := func(t *testing.T, got []dashboard.ScheduledRun) time.Time {
		t.Helper()
		require.Len(t, got, 1)

		return got[0].FailingSince
	}

	store := newTestStore(t)
	assert.Equal(t, day(0), since(t, recordScheduled(t, store, scheduledRun(1, true, day(0)))))
	assert.Equal(t, day(0), since(t, recordScheduled(t, store, scheduledRun(2, true, day(1)))), "the next night")
	assert.Equal(t, day(0), since(t, recordScheduled(t, store, scheduledRun(2, true, day(2)))), "a rerun")
	assert.Empty(t, recordScheduled(t, store, scheduledRun(3, false, day(3))))
	assert.Equal(t, day(4), since(t, recordScheduled(t, store, scheduledRun(4, true, day(4)))), "after a success")
}
