package settings_test

import (
	"testing"
	"time"

	"github.com/alrayyes/forge-dashboard/internal/dashboard"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

// A run by hand costs a request, so it is only asked about where a row offers
// one: a workflow that can be run by hand and has no scheduled run to show.
func TestCollectSchedules_ReadsARunByHandOnlyWhereARowNeedsIt(t *testing.T) {
	t.Parallel()

	longAgo := time.Now().Add(-72 * time.Hour)
	ranLongAgo := &dashboard.ScheduleRun{ID: 7, Status: dashboard.ScheduleRunSuccess, CreatedAt: longAgo}
	ranJustNow := &dashboard.ScheduleRun{ID: 7, Status: dashboard.ScheduleRunSuccess, CreatedAt: time.Now()}
	tests := []struct {
		name   string
		last   *dashboard.ScheduleRun
		change func(*dashboard.WorkflowSchedule)
		asked  int
	}{
		{name: "missed", last: ranLongAgo, asked: 1},
		{name: "no runs yet", asked: 1},
		{name: "on time", last: ranJustNow},
		{name: "not to be run by hand", change: func(w *dashboard.WorkflowSchedule) { w.Dispatchable = false }},
		{name: "turned off", change: func(w *dashboard.WorkflowSchedule) { w.State = dashboard.WorkflowDisabledManually }},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			t.Parallel()
			source := newScheduleSource()
			wf := nightly("0 3 * * *")
			if tt.change != nil {
				tt.change(&wf)
			}
			source.workflow, source.last = &wf, tt.last
			source.hand = &dashboard.ScheduleRun{ID: 9, Status: dashboard.ScheduleRunFailure, URL: "https://forge.example/run/9", CreatedAt: time.Unix(longAgo.Unix()+3600, 0).UTC()}
			agg, store := collectOf(t, source)
			// Seen three days ago, so a run can be overdue by now.
			require.NoError(t, store.SaveWorkflowSchedules(t.Context(), dashboard.ForgeGitHub, "o/a", "t0", []dashboard.WorkflowSchedule{wf}, longAgo))

			agg.CollectSchedules(t.Context(), store)

			assert.Equal(t, tt.asked, source.count("hand o/a"))
			got := onlySchedule(t, store)
			if tt.asked == 0 {
				assert.Nil(t, got.HandRun)

				return
			}
			assert.Equal(t, source.hand, got.HandRun)
		})
	}
}

func TestCollectSchedules_KeepsTheRunByHandWhenItCannotBeReadAgain(t *testing.T) {
	t.Parallel()
	source := newScheduleSource()
	source.hand = &dashboard.ScheduleRun{ID: 9, Status: dashboard.ScheduleRunRunning}
	source.neverRan = true
	agg, store := collectOf(t, source)
	agg.CollectSchedules(t.Context(), store)
	source.handErr = assert.AnError

	agg.CollectSchedules(t.Context(), store)

	got := onlySchedule(t, store)
	require.NotNil(t, got.HandRun)
	assert.EqualValues(t, 9, got.HandRun.ID)
	assert.Empty(t, got.RunReason, "the scheduled run was read")
}
