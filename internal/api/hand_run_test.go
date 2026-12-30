package api_test

import (
	"encoding/json"
	"net/http"
	"strings"
	"testing"
	"time"

	"github.com/alrayyes/forge-dashboard/internal/api"
	"github.com/alrayyes/forge-dashboard/internal/dashboard"
	"github.com/alrayyes/forge-dashboard/internal/settings"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

type handRunRow struct {
	RunByHand *struct {
		Available bool   `json:"available"`
		Code      string `json:"code"`
		Reason    string `json:"reason"`
	} `json:"runByHand"`
	LastRunByHand *struct {
		ID     int64  `json:"id"`
		Status string `json:"status"`
		URL    string `json:"url"`
	} `json:"lastRunByHand"`
}

// handRunRowOf waits for the board to know the repository, then reads the one
// scheduled workflow's row.
func handRunRowOf(t *testing.T, srvURL string, cookie *http.Cookie) handRunRow {
	t.Helper()

	var list struct {
		Workflows []handRunRow `json:"workflows"`
	}
	require.Eventually(t, func() bool {
		req, got := record(t, http.MethodGet, srvURL+"/api/v1/scheduled-workflows", cookie)
		require.Equal(t, http.StatusOK, got.status, string(got.body))
		validateAgainstSpec(t, req, got)
		list.Workflows = nil
		require.NoError(t, json.Unmarshal(got.body, &list))

		return len(list.Workflows) == 1
	}, pollBudget, 10*time.Millisecond)

	return list.Workflows[0]
}

func seedHandRun(t *testing.T, store *settings.Store, gh dashboard.Forge, repo string, w dashboard.WorkflowSchedule, last, hand *dashboard.ScheduleRun) {
	t.Helper()

	ctx := t.Context()
	w.Schedules = []dashboard.CronLine{{Cron: "0 * * * *"}}
	require.NoError(t, store.SaveWorkflowSchedules(ctx, gh, repo, "h", []dashboard.WorkflowSchedule{w}, scheduleDay(0, 0)))
	require.NoError(t, store.SaveScheduledLastRun(ctx, gh, repo, w.File, last, scheduleDay(11, 22)))
	require.NoError(t, store.SaveScheduledHandRun(ctx, gh, repo, w.File, hand))
}

func TestScheduledWorkflows_SaysWhetherARowCanBeRunByHand(t *testing.T) {
	t.Parallel()

	missed := ranAt(scheduleDay(8, 0))
	handAt := func(at time.Time) *dashboard.ScheduleRun {
		return &dashboard.ScheduleRun{ID: 9, Status: dashboard.ScheduleRunSuccess, URL: "https://x/9", CreatedAt: at}
	}
	plain := dashboard.WorkflowSchedule{File: "a.yml", State: dashboard.WorkflowActive, Dispatchable: true}
	noDispatch := plain
	noDispatch.Dispatchable = false
	off := plain
	off.State = dashboard.WorkflowDisabledInactivity

	for name, tt := range map[string]struct {
		workflow   dashboard.WorkflowSchedule
		last, hand *dashboard.ScheduleRun
		// code is "-" for a row that offers no run, "" for one that does.
		code    string
		handRun bool
	}{
		"missed":                      {workflow: plain, last: missed},
		"no runs yet":                 {workflow: plain},
		"on time":                     {workflow: plain, last: ranAt(scheduleDay(11, 0)), hand: handAt(scheduleDay(11, 10)), code: "-"},
		"without workflow_dispatch":   {workflow: noDispatch, last: missed, code: "no_dispatch"},
		"turned off":                  {workflow: off, code: "workflow_disabled"},
		"run by hand since the miss":  {workflow: plain, last: missed, hand: handAt(scheduleDay(10, 0)), handRun: true},
		"run by hand before the miss": {workflow: plain, last: missed, hand: handAt(scheduleDay(8, 30))},
		"run by hand and no runs yet": {workflow: plain, hand: handAt(scheduleDay(10, 0)), handRun: true},
	} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()
			var deps *api.Deps
			srvURL, cookie := newTestServerWithForgeSource(t, dashboard.ForgeGitHub, scheduleListSource{}, func(d *api.Deps) { deps = d })
			_, got := record(t, http.MethodGet, srvURL+"/api/v1/dashboard", cookie)
			require.Equal(t, http.StatusOK, got.status, string(got.body))
			// Forgejo, where a run two hours late is missed.
			seedHandRun(t, deps.SettingsStore, dashboard.ForgeForgejo, "o/r", tt.workflow, tt.last, tt.hand)

			row := handRunRowOf(t, srvURL, cookie)

			if tt.code == "-" {
				assert.Nil(t, row.RunByHand)
			} else {
				require.NotNil(t, row.RunByHand)
				assert.Equal(t, tt.code, row.RunByHand.Code)
				assert.Equal(t, tt.code == "", row.RunByHand.Available)
				assert.Equal(t, tt.code == "", row.RunByHand.Reason == "")
			}
			if !tt.handRun {
				assert.Nil(t, row.LastRunByHand)

				return
			}
			require.NotNil(t, row.LastRunByHand)
			assert.EqualValues(t, 9, row.LastRunByHand.ID)
			assert.Equal(t, "success", row.LastRunByHand.Status)
			assert.Equal(t, "https://x/9", row.LastRunByHand.URL)
		})
	}
}

func TestScheduledWorkflows_SaysAConnectionCannotStartARun(t *testing.T) {
	t.Parallel()

	granted := strings.Replace(fullyGranted, `"actions":"write"`, `"actions":"read"`, 1)
	url, cookie, store := installationWorkflowBoardWithStore(t, newRefusingGitHub(t, granted))
	_, got := record(t, http.MethodGet, url+"/api/v1/dashboard", cookie)
	require.Equal(t, http.StatusOK, got.status, string(got.body))
	seedHandRun(t, store, dashboard.ForgeGitHub, "alrayyes/a", dashboard.WorkflowSchedule{File: "a.yml", State: dashboard.WorkflowActive, Dispatchable: true}, nil, nil)

	row := handRunRowOf(t, url, cookie)

	require.NotNil(t, row.RunByHand)
	assert.False(t, row.RunByHand.Available)
	assert.Equal(t, "permission", row.RunByHand.Code)
	assert.Equal(t, "The acme installation is missing Actions: needs write access, has read access. Accept the permissions on GitHub.", row.RunByHand.Reason)
}
