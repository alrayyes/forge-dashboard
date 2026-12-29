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
