package api_test

import (
	"context"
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

// scheduleListSource is a forge with three repositories.
type scheduleListSource struct{}

func (scheduleListSource) Forge() dashboard.Forge { return dashboard.ForgeGitHub }

func (scheduleListSource) Fetch(context.Context) dashboard.Result {
	out := dashboard.Result{Health: dashboard.ForgeHealth{Forge: dashboard.ForgeGitHub, Reachable: true, RepoCount: 3}}
	for _, name := range []string{"o/r", "o/ignored", "o/unread"} {
		out.Repos = append(out.Repos, dashboard.Repo{Forge: dashboard.ForgeGitHub, FullName: name})
	}

	return out
}

type listedSchedules struct {
	Workflows []struct {
		FullName  string `json:"fullName"`
		Workflow  string `json:"workflow"`
		Schedules []struct {
			Cron  string `json:"cron"`
			Error string `json:"error"`
		} `json:"schedules"`
		State         string     `json:"state"`
		NextRunAt     *time.Time `json:"nextRunAt"`
		LastRunStatus string     `json:"lastRunStatus"`
		LastRunReason string     `json:"lastRunReason"`
		LastRunReadAt *time.Time `json:"lastRunReadAt"`
		LastRun       *struct {
			Status     string     `json:"status"`
			FinishedAt *time.Time `json:"finishedAt"`
		} `json:"lastRun"`
		FailingSince *time.Time `json:"failingSince"`
	} `json:"workflows"`
	Unread []struct {
		FullName string     `json:"fullName"`
		Reason   string     `json:"reason"`
		ReadAt   *time.Time `json:"readAt"`
	} `json:"unread"`
}

var scheduleReadAt = time.Date(2026, 11, 2, 9, 0, 0, 0, time.UTC)

// seedSchedules keeps what a collection would have: o/r read with a workflow
// of each kind, o/ignored with one, and o/unread never read.
func seedSchedules(t *testing.T) func(d *api.Deps) {
	t.Helper()

	workflow := func(file string, state dashboard.WorkflowState, crons ...string) dashboard.WorkflowSchedule {
		w := dashboard.WorkflowSchedule{File: file, Name: file, URL: "https://x/" + file, State: state}
		for _, c := range crons {
			w.Schedules = append(w.Schedules, dashboard.CronLine{Cron: c})
		}

		return w
	}

	return func(d *api.Deps) {
		store, gh, ctx := d.SettingsStore, dashboard.ForgeGitHub, t.Context()
		require.NoError(t, store.SaveWorkflowSchedules(ctx, gh, "o/r", "h", []dashboard.WorkflowSchedule{
			workflow("a.yml", dashboard.WorkflowActive, "45 23 * * *", "15 0 * * *"),
			workflow("b.yml", dashboard.WorkflowActive, "0 3 * * *", "not a cron"),
			workflow("c.yml", dashboard.WorkflowDisabledManually, "0 3 * * *"),
			workflow("d.yml", dashboard.WorkflowActive, "0 3 * * *"),
		}, scheduleReadAt))
		run := &dashboard.ScheduleRun{ID: 1, Status: dashboard.ScheduleRunFailure, StartedAt: scheduleReadAt, FinishedAt: scheduleReadAt.Add(time.Minute)}
		require.NoError(t, store.SaveScheduledLastRun(ctx, gh, "o/r", "a.yml", run, scheduleReadAt))
		require.NoError(t, store.SaveScheduledLastRun(ctx, gh, "o/r", "b.yml", nil, scheduleReadAt))
		require.NoError(t, store.SaveScheduledLastRun(ctx, gh, "o/r", "c.yml", run, scheduleReadAt))
		require.NoError(t, store.FailScheduledLastRun(ctx, gh, "o/r", "c.yml", dashboard.ScheduleBudgetSpent))
		require.NoError(t, store.RecordScheduledRun(ctx, dashboard.ScheduledRun{
			Forge: gh, Repo: "o/r", Workflow: "a.yml", RunID: 1, Failed: true, FinishedAt: scheduleReadAt,
		}))
		require.NoError(t, store.SaveWorkflowSchedules(ctx, gh, "o/ignored", "h",
			[]dashboard.WorkflowSchedule{workflow("a.yml", dashboard.WorkflowActive, "0 3 * * *")}, scheduleReadAt))
		require.NoError(t, store.IgnoreRepo(ctx, "github", "o/ignored", true, false))
	}
}

func scheduleListServer(t *testing.T) (string, *http.Cookie) {
	t.Helper()

	srvURL, cookie := newTestServerWithForgeSource(t, dashboard.ForgeGitHub, scheduleListSource{}, seedSchedules(t))
	_, got := record(t, http.MethodGet, srvURL+"/api/v1/dashboard", cookie)
	require.Equal(t, http.StatusOK, got.status, string(got.body))

	return srvURL, cookie
}

func listSchedules(t *testing.T, srvURL string, cookie *http.Cookie) listedSchedules {
	t.Helper()

	req, got := record(t, http.MethodGet, srvURL+"/api/v1/scheduled-workflows", cookie)
	require.Equal(t, http.StatusOK, got.status, string(got.body))
	validateAgainstSpec(t, req, got)
	var list listedSchedules
	require.NoError(t, json.Unmarshal(got.body, &list))

	return list
}

func TestScheduledWorkflows_ListsEachWithItsLastAndNextRun(t *testing.T) {
	t.Parallel()
	srvURL, cookie := scheduleListServer(t)
	var list listedSchedules
	require.Eventually(t, func() bool {
		list = listSchedules(t, srvURL, cookie)

		return len(list.Unread) == 1
	}, pollBudget, 10*time.Millisecond)

	require.Len(t, list.Workflows, 4, "the ignored repository's is left out")
	a, b, c, d := list.Workflows[0], list.Workflows[1], list.Workflows[2], list.Workflows[3]

	require.NotNil(t, a.NextRunAt)
	assert.True(t, a.NextRunAt.After(time.Now()))
	assert.Less(t, time.Until(*a.NextRunAt), 24*time.Hour)
	assert.Contains(t, []int{23, 0}, a.NextRunAt.UTC().Hour())
	assert.Equal(t, "run", a.LastRunStatus)
	require.NotNil(t, a.LastRun)
	assert.Equal(t, "failure", a.LastRun.Status)
	assert.NotNil(t, a.FailingSince)

	assert.Nil(t, b.NextRunAt)
	assert.Empty(t, b.Schedules[0].Error)
	assert.NotEmpty(t, b.Schedules[1].Error)
	assert.Equal(t, "none", b.LastRunStatus)
	assert.Nil(t, b.LastRun)

	assert.Equal(t, "disabledManually", c.State)
	assert.Nil(t, c.NextRunAt)
	assert.Equal(t, "unknown", c.LastRunStatus)
	assert.Equal(t, "budget", c.LastRunReason)
	require.NotNil(t, c.LastRun)
	require.NotNil(t, c.LastRunReadAt)
	assert.True(t, c.LastRunReadAt.Equal(scheduleReadAt))

	assert.Equal(t, "unknown", d.LastRunStatus)
	assert.Equal(t, "notReadYet", d.LastRunReason)
	assert.Nil(t, d.LastRunReadAt)

	assert.Equal(t, "o/unread", list.Unread[0].FullName)
	assert.Equal(t, "notReadYet", list.Unread[0].Reason)
	assert.Nil(t, list.Unread[0].ReadAt)
}

func TestScheduledWorkflows_WantsASession(t *testing.T) {
	t.Parallel()
	srvURL, _ := scheduleListServer(t)

	_, got := record(t, http.MethodGet, srvURL+"/api/v1/scheduled-workflows", nil)

	assert.Equal(t, http.StatusUnauthorized, got.status)
}

func TestMCP_GetScheduledWorkflows(t *testing.T) {
	t.Parallel()
	srvURL, cookie := scheduleListServer(t)
	session := connectMCP(t, srvURL, createAPIToken(t, srvURL, cookie))

	result, err := session.CallTool(t.Context(), &mcp.CallToolParams{Name: "get_scheduled_workflows"})

	require.NoError(t, err)
	require.False(t, result.IsError)
	content, ok := result.StructuredContent.(map[string]any)
	require.True(t, ok)
	assert.Len(t, content["workflows"], 4)
}

// forgejoListSource is a Forgejo with one repository.
type forgejoListSource struct{}

func (forgejoListSource) Forge() dashboard.Forge { return dashboard.ForgeForgejo }

func (forgejoListSource) Fetch(context.Context) dashboard.Result {
	return dashboard.Result{
		Health: dashboard.ForgeHealth{Forge: dashboard.ForgeForgejo, Reachable: true, RepoCount: 1},
		Repos:  []dashboard.Repo{{Forge: dashboard.ForgeForgejo, FullName: "o/fj"}},
	}
}

func TestScheduledWorkflows_AnIntervalLineKeepsTheOthersNextRun(t *testing.T) {
	t.Parallel()
	var deps *api.Deps
	srvURL, cookie := newTestServerWithForgeSource(t, dashboard.ForgeForgejo, forgejoListSource{}, func(d *api.Deps) { deps = d })
	_, got := record(t, http.MethodGet, srvURL+"/api/v1/dashboard", cookie)
	require.Equal(t, http.StatusOK, got.status, string(got.body))
	// Kept after the sign-in: saving a forge's address clears what was read.
	require.NoError(t, deps.SettingsStore.SaveWorkflowSchedules(t.Context(), dashboard.ForgeForgejo, "o/fj", "h",
		[]dashboard.WorkflowSchedule{
			{File: "a.yml", State: dashboard.WorkflowStateUnknown, Schedules: []dashboard.CronLine{{Cron: "@every 1h"}, {Cron: "0 3 * * *"}}},
			{File: "b.yml", State: dashboard.WorkflowStateUnknown, Schedules: []dashboard.CronLine{{Cron: "@every 1h"}}},
		}, scheduleReadAt))

	var list listedSchedules
	require.Eventually(t, func() bool {
		list = listSchedules(t, srvURL, cookie)

		return len(list.Workflows) == 2
	}, pollBudget, 10*time.Millisecond)

	a, b := list.Workflows[0], list.Workflows[1]
	require.NotNil(t, a.NextRunAt)
	assert.Equal(t, 3, a.NextRunAt.UTC().Hour())
	assert.Contains(t, a.Schedules[0].Error, "next time can't be worked out")
	assert.Nil(t, b.NextRunAt)
	assert.NotEmpty(t, b.Schedules[0].Error)
}
