package api_test

import (
	"encoding/json"
	"net/http"
	"testing"
	"time"

	"github.com/alrayyes/forge-dashboard/internal/api"
	"github.com/alrayyes/forge-dashboard/internal/dashboard"
	"github.com/modelcontextprotocol/go-sdk/mcp"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

type missedRun struct {
	LastRunAt  *time.Time `json:"lastRunAt"`
	FirstDueAt time.Time  `json:"firstDueAt"`
	DueCount   int        `json:"dueCount"`
}

func scheduleDay(hour, minute int) time.Time {
	return time.Date(2026, 12, 2, hour, minute, 0, 0, time.UTC)
}

type missedCase struct {
	name string
	// crons is hourly when empty.
	crons []string
	state dashboard.WorkflowState
	// since is when the workflow was first seen, two days before when zero.
	since time.Time
	// run is the newest scheduled run, nil for none.
	run    *dashboard.ScheduleRun
	readAt time.Time
	// unknown marks the newest read of the run as failed.
	unknown bool
	want    *missedRun
}

func ranAt(at time.Time) *dashboard.ScheduleRun {
	return &dashboard.ScheduleRun{ID: 1, Status: dashboard.ScheduleRunSuccess, CreatedAt: at, StartedAt: at}
}

func missedCases() []missedCase {
	eight := scheduleDay(8, 0)
	readAt := scheduleDay(11, 22)
	three := &missedRun{LastRunAt: &eight, FirstDueAt: scheduleDay(9, 0), DueCount: 3}
	awaiting := ranAt(eight)
	awaiting.Status = dashboard.ScheduleRunAwaitingApproval
	rerun := ranAt(eight)
	rerun.StartedAt = scheduleDay(11, 0)
	noTime := &dashboard.ScheduleRun{ID: 1, Status: dashboard.ScheduleRunQueued}

	return []missedCase{
		{name: "three due since the last run", run: ranAt(eight), readAt: readAt, want: three},
		{name: "the oldest due is just two hours old", run: ranAt(eight), readAt: scheduleDay(11, 0)},
		{name: "a second over two hours", run: ranAt(eight), readAt: scheduleDay(11, 0).Add(time.Second), want: three},
		{
			name: "no scheduled run ever", since: scheduleDay(8, 30), readAt: readAt,
			want: &missedRun{FirstDueAt: scheduleDay(9, 0), DueCount: 3},
		},
		{
			name: "due before it was seen as it is", run: ranAt(eight), since: scheduleDay(10, 30), readAt: scheduleDay(13, 30),
			want: &missedRun{LastRunAt: &eight, FirstDueAt: scheduleDay(11, 0), DueCount: 3},
		},
		{name: "only just seen", run: ranAt(eight), since: scheduleDay(10, 30), readAt: readAt},
		{name: "the last run is not known", run: ranAt(eight), readAt: readAt, unknown: true},
		{name: "a run with no time", run: noTime, readAt: readAt},
		{name: "turned off", state: dashboard.WorkflowDisabledInactivity, run: ranAt(eight), readAt: readAt},
		{name: "a run waits for approval", run: awaiting, readAt: readAt},
		{name: "a rerun is a run by hand", run: rerun, readAt: readAt, want: three},
		{name: "a line that can't be read", crons: []string{"0 * * * *", "not a cron"}, run: ranAt(eight), readAt: readAt},
		{name: "two lines due together count once", crons: []string{"0 * * * *", "0 9,10 * * *"}, run: ranAt(eight), readAt: readAt, want: three},
		{
			name: "no more than a thousand are counted", crons: []string{"* * * * *"}, run: ranAt(eight), readAt: eight.Add(48 * time.Hour),
			want: &missedRun{LastRunAt: &eight, FirstDueAt: scheduleDay(8, 1), DueCount: 1000},
		},
	}
}

type missedList struct {
	Workflows []struct {
		Workflow string     `json:"workflow"`
		Missed   *missedRun `json:"missed"`
	} `json:"workflows"`
}

func seedMissed(t *testing.T, d *api.Deps, file string, c missedCase) {
	t.Helper()
	// Forgejo, whose two-hour allowance these cases are built around.
	store, gh, ctx := d.SettingsStore, dashboard.ForgeForgejo, t.Context()
	if c.crons == nil {
		c.crons = []string{"0 * * * *"}
	}
	if c.state == "" {
		c.state = dashboard.WorkflowActive
	}
	if c.since.IsZero() {
		c.since = scheduleDay(0, 0).Add(-48 * time.Hour)
	}
	w := dashboard.WorkflowSchedule{File: file, Name: file, URL: "https://x/" + file, State: c.state}
	for _, line := range c.crons {
		w.Schedules = append(w.Schedules, dashboard.CronLine{Cron: line})
	}
	// Each in its own repository's place: a save replaces the whole list.
	require.NoError(t, store.SaveWorkflowSchedules(ctx, gh, "o/r", "h", []dashboard.WorkflowSchedule{w}, c.since))
	require.NoError(t, store.SaveScheduledLastRun(ctx, gh, "o/r", file, c.run, c.readAt))
	if c.unknown {
		require.NoError(t, store.FailScheduledLastRun(ctx, gh, "o/r", file, dashboard.ScheduleReadFailed))
	}
}

func TestScheduledWorkflows_SaysWhenARunNeverStarted(t *testing.T) {
	t.Parallel()
	for _, c := range missedCases() {
		t.Run(c.name, func(t *testing.T) {
			t.Parallel()
			var deps *api.Deps
			srvURL, cookie := newTestServerWithForgeSource(t, dashboard.ForgeGitHub, scheduleListSource{}, func(d *api.Deps) { deps = d })
			_, got := record(t, http.MethodGet, srvURL+"/api/v1/dashboard", cookie)
			require.Equal(t, http.StatusOK, got.status, string(got.body))
			seedMissed(t, deps, "a.yml", c)

			var list missedList
			require.Eventually(t, func() bool {
				req, got := record(t, http.MethodGet, srvURL+"/api/v1/scheduled-workflows", cookie)
				require.Equal(t, http.StatusOK, got.status, string(got.body))
				validateAgainstSpec(t, req, got)
				list = missedList{}
				require.NoError(t, json.Unmarshal(got.body, &list))

				return len(list.Workflows) == 1
			}, pollBudget, 10*time.Millisecond)

			assert.Equal(t, c.want, list.Workflows[0].Missed)
		})
	}
}

func TestMCP_GetScheduledWorkflowsSaysWhatWasMissed(t *testing.T) {
	t.Parallel()
	var deps *api.Deps
	srvURL, cookie := newTestServerWithForgeSource(t, dashboard.ForgeGitHub, scheduleListSource{}, func(d *api.Deps) { deps = d })
	_, got := record(t, http.MethodGet, srvURL+"/api/v1/dashboard", cookie)
	require.Equal(t, http.StatusOK, got.status, string(got.body))
	seedMissed(t, deps, "a.yml", missedCases()[0])
	session := connectMCP(t, srvURL, createAPIToken(t, srvURL, cookie))

	var workflows []any
	require.Eventually(t, func() bool {
		result, err := session.CallTool(t.Context(), &mcp.CallToolParams{Name: "get_scheduled_workflows"})
		require.NoError(t, err)
		require.False(t, result.IsError)
		content, ok := result.StructuredContent.(map[string]any)
		require.True(t, ok)
		workflows, ok = content["workflows"].([]any)

		return ok && len(workflows) == 1
	}, pollBudget, 10*time.Millisecond)

	workflow, ok := workflows[0].(map[string]any)
	require.True(t, ok)
	missed, err := json.Marshal(workflow["missed"])
	require.NoError(t, err)
	assert.JSONEq(t, `{"lastRunAt":"2026-12-02T08:00:00Z","firstDueAt":"2026-12-02T09:00:00Z","dueCount":3}`, string(missed))
}
