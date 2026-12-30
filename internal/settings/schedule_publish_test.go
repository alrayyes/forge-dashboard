package settings_test

import (
	"testing"
	"time"

	"github.com/alrayyes/forge-dashboard/internal/dashboard"
	"github.com/stretchr/testify/require"
)

func toldAgain(updates <-chan dashboard.Snapshot) bool {
	select {
	case <-updates:
		return true
	default:
		return false
	}
}

func TestCollectSchedules_PublishesWhenAMissAppearsAndResolves(t *testing.T) {
	t.Parallel()
	source := newScheduleSource()
	source.neverRan = true
	source.repos = []string{"o/a"}
	agg, store := collectOf(t, source)
	// Seen three days ago, and never run by its schedule since.
	require.NoError(t, store.SaveWorkflowSchedules(t.Context(), dashboard.ForgeGitHub, "o/a", "t0",
		[]dashboard.WorkflowSchedule{nightly("0 3 * * *")}, time.Now().Add(-72*time.Hour)))
	updates, unsubscribe := agg.Subscribe()
	defer unsubscribe()

	agg.CollectSchedules(t.Context(), store)

	require.NotNil(t, onlySchedule(t, store).Missed())
	require.True(t, toldAgain(updates), "a miss appeared")

	agg.CollectSchedules(t.Context(), store)

	require.False(t, toldAgain(updates), "nothing a row lists changed")

	source.neverRan = false
	source.last = &dashboard.ScheduleRun{ID: 8, Status: dashboard.ScheduleRunSuccess, CreatedAt: time.Now()}
	agg.CollectSchedules(t.Context(), store)

	require.Nil(t, onlySchedule(t, store).Missed())
	require.True(t, toldAgain(updates), "the miss resolved")
}

func TestCollectSchedules_PublishesWhenAMissedLinesLastRunMoves(t *testing.T) {
	t.Parallel()
	source := newScheduleSource()
	source.repos = []string{"o/a"}
	source.last = &dashboard.ScheduleRun{
		ID: 8, Status: dashboard.ScheduleRunSuccess, CreatedAt: time.Now().Add(-72 * time.Hour), URL: "https://forge.invalid/runs/8",
	}
	agg, store := collectOf(t, source)
	require.NoError(t, store.SaveWorkflowSchedules(t.Context(), dashboard.ForgeGitHub, "o/a", "t0",
		[]dashboard.WorkflowSchedule{nightly("0 3 * * *")}, time.Now().Add(-96*time.Hour)))
	agg.CollectSchedules(t.Context(), store)
	require.NotNil(t, onlySchedule(t, store).Missed())
	updates, unsubscribe := agg.Subscribe()
	defer unsubscribe()

	moved := *source.last
	moved.URL = "https://forge.invalid/runs/8/attempts/2"
	source.last = &moved
	agg.CollectSchedules(t.Context(), store)

	require.True(t, toldAgain(updates), "the line links elsewhere")
}

func TestCollectSchedules_PublishesWhenAMissedLinesRunByHandMoves(t *testing.T) {
	t.Parallel()
	source := newScheduleSource()
	source.neverRan = true
	source.repos = []string{"o/a"}
	agg, store := collectOf(t, source)
	require.NoError(t, store.SaveWorkflowSchedules(t.Context(), dashboard.ForgeGitHub, "o/a", "t0",
		[]dashboard.WorkflowSchedule{nightly("0 3 * * *")}, time.Now().Add(-72*time.Hour)))
	agg.CollectSchedules(t.Context(), store)
	updates, unsubscribe := agg.Subscribe()
	defer unsubscribe()

	source.hand = &dashboard.ScheduleRun{ID: 9, Status: dashboard.ScheduleRunRunning, CreatedAt: time.Now()}
	agg.CollectSchedules(t.Context(), store)

	require.True(t, toldAgain(updates), "a run by hand appeared")

	ended := *source.hand
	ended.Status = dashboard.ScheduleRunSuccess
	source.hand = &ended
	agg.CollectSchedules(t.Context(), store)

	require.True(t, toldAgain(updates), "it finished")
}

func TestCollectSchedules_PublishesWhenAWorkflowTurnsInactiveAndBack(t *testing.T) {
	t.Parallel()
	source := newScheduleSource()
	source.repos = []string{"o/a"}
	wf := nightly("0 3 * * *")
	wf.State = dashboard.WorkflowDisabledManually
	source.workflow = &wf
	agg, store := collectOf(t, source)
	agg.CollectSchedules(t.Context(), store)
	updates, unsubscribe := agg.Subscribe()
	defer unsubscribe()

	// Off before and off after, but only this one has a line.
	wf.State = dashboard.WorkflowDisabledInactivity
	agg.CollectSchedules(t.Context(), store)

	require.True(t, toldAgain(updates), "an inactive line appeared")

	wf.URL = "https://forge.example/moved"
	agg.CollectSchedules(t.Context(), store)

	require.True(t, toldAgain(updates), "its link changed")

	wf.State = dashboard.WorkflowActive
	agg.CollectSchedules(t.Context(), store)

	require.True(t, toldAgain(updates), "it was turned on")
}
