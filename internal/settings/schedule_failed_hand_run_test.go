package settings_test

import (
	"testing"
	"time"

	"github.com/alrayyes/forge-dashboard/internal/dashboard"
	"github.com/alrayyes/forge-dashboard/internal/settings"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

// lastRunAgo is a scheduled run that ran recently enough for nothing to be
// missed.
func lastRunAgo(status dashboard.ScheduleRunStatus, ago time.Duration) *dashboard.ScheduleRun {
	at := time.Now().Add(-ago).UTC().Truncate(time.Second)

	return &dashboard.ScheduleRun{ID: 8, Status: status, CreatedAt: at, StartedAt: at, FinishedAt: at.Add(time.Minute)}
}

func deliverFailure(t *testing.T, store *settings.Store, id int64, failed bool) {
	t.Helper()
	require.NoError(t, store.RecordScheduledRun(t.Context(), dashboard.ScheduledRun{
		Forge: dashboard.ForgeGitHub, Repo: "o/a", Workflow: "nightly.yml", RunID: id, Failed: failed,
		FinishedAt: time.Now().Add(-time.Hour),
	}))
}

func TestCollectSchedules_ReadsARunByHandOfAFailedWorkflow(t *testing.T) {
	t.Parallel()

	tests := map[string]struct {
		last      dashboard.ScheduleRunStatus
		delivered *bool
		want      int
	}{
		"its last scheduled run failed":    {last: dashboard.ScheduleRunFailure, want: 1},
		"its last scheduled run passed":    {last: dashboard.ScheduleRunSuccess, want: 0},
		"a newer run was delivered failed": {last: dashboard.ScheduleRunSuccess, delivered: new(true), want: 1},
		"a newer run was delivered passed": {last: dashboard.ScheduleRunSuccess, delivered: new(false), want: 0},
	}
	for name, tt := range tests {
		t.Run(name, func(t *testing.T) {
			t.Parallel()
			source := newScheduleSource()
			source.repos = []string{"o/a"}
			source.last = lastRunAgo(tt.last, 2*time.Hour)
			agg, store := collectOf(t, source)
			if tt.delivered != nil {
				deliverFailure(t, store, 9, *tt.delivered)
			}

			agg.CollectSchedules(t.Context(), store)

			assert.Equal(t, tt.want, source.count("hand o/a"))
			assert.Equal(t, tt.want, source.count("hand on trunk"), "only the default branch counts")
		})
	}
}

func TestCollectSchedules_PublishesWhenAFailedLinesRunByHandMoves(t *testing.T) {
	t.Parallel()
	source := newScheduleSource()
	source.repos = []string{"o/a"}
	source.last = lastRunAgo(dashboard.ScheduleRunFailure, 2*time.Hour)
	agg, store := collectOf(t, source)
	agg.CollectSchedules(t.Context(), store)
	updates, unsubscribe := agg.Subscribe()
	defer unsubscribe()

	source.hand = &dashboard.ScheduleRun{ID: 9, Status: dashboard.ScheduleRunRunning, Branch: "trunk", CreatedAt: time.Now()}
	agg.CollectSchedules(t.Context(), store)

	require.True(t, toldAgain(updates), "a run by hand appeared")

	ended := *source.hand
	ended.Status = dashboard.ScheduleRunSuccess
	source.hand = &ended
	agg.CollectSchedules(t.Context(), store)

	require.True(t, toldAgain(updates), "it passed")
}
