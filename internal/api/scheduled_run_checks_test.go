package api_test

import (
	"context"
	"encoding/json"
	"io"
	"net/http"
	"net/url"
	"testing"
	"time"

	"github.com/alrayyes/forge-dashboard/internal/api"
	"github.com/alrayyes/forge-dashboard/internal/dashboard"
	"github.com/modelcontextprotocol/go-sdk/mcp"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

// fakeRunChecksSource is a fakeJobLogSource that also lists every job of a run.
type fakeRunChecksSource struct {
	fakeJobLogSource
	checks    []dashboard.Check
	checksErr error
	runs      []dashboard.ScheduleRun
	files     []string
}

func (f *fakeRunChecksSource) RunChecks(_ context.Context, owner, name string, run dashboard.ScheduleRun, file string) ([]dashboard.Check, error) {
	f.lastOwner, f.lastName = owner, name
	f.runs, f.files = append(f.runs, run), append(f.files, file)

	return f.checks, f.checksErr
}

var runChecksStarted = time.Date(2026, 12, 26, 2, 0, 0, 0, time.UTC)

func finishedChecks() []dashboard.Check {
	return []dashboard.Check{
		{Name: "lint", State: dashboard.CheckSuccess, JobID: 1, RunID: 41, Workflow: "nightly"},
		{Name: "browser tests", State: dashboard.CheckFailure, JobID: 2, RunID: 41, Workflow: "nightly", FailedStep: "Run the tests"},
		{Name: "publish", State: dashboard.CheckSkipped, JobID: 3, RunID: 41, Workflow: "nightly"},
	}
}

func newRunChecksSource() *fakeRunChecksSource {
	return &fakeRunChecksSource{
		forge:  dashboard.ForgeGitHub,
		repos:  []string{"demo-lab/portal"},
		checks: finishedChecks(),
	}
}

// newRunChecksServer is a server whose board tracks demo-lab/portal, whose
// stored schedule says run 41 of nightly.yml is the last, with status.
func newRunChecksServer(t *testing.T, source dashboard.Source, status dashboard.ScheduleRunStatus) (string, *http.Cookie) {
	t.Helper()

	return newTestServerWithForgeSource(t, dashboard.ForgeGitHub, source, func(d *api.Deps) {
		store, gh, ctx := d.SettingsStore, dashboard.ForgeGitHub, t.Context()
		var workflows []dashboard.WorkflowSchedule
		for _, file := range []string{"nightly.yml", "weekly.yml"} {
			workflows = append(workflows, dashboard.WorkflowSchedule{
				File: file, Name: file, URL: "https://x/" + file, State: dashboard.WorkflowActive,
				Schedules: []dashboard.CronLine{{Cron: "0 3 * * *"}},
			})
		}
		require.NoError(t, store.SaveWorkflowSchedules(ctx, gh, "demo-lab/portal", "h", workflows, runChecksStarted))
		require.NoError(t, store.SaveWorkflowSchedules(ctx, gh, "demo-lab/elsewhere", "h", workflows, runChecksStarted))
		run := &dashboard.ScheduleRun{
			ID: 41, Status: status, URL: "https://x/runs/41", Commit: "5555555555555555555555555555555555555555",
			StartedAt: runChecksStarted,
		}
		if status != dashboard.ScheduleRunRunning {
			run.FinishedAt = runChecksStarted.Add(time.Minute)
		}
		require.NoError(t, store.SaveScheduledLastRun(ctx, gh, "demo-lab/portal", "nightly.yml", run, runChecksStarted))
		require.NoError(t, store.SaveScheduledLastRun(ctx, gh, "demo-lab/elsewhere", "nightly.yml", run, runChecksStarted))
	})
}

func runChecksURL(srvURL, fullName, workflow string) string {
	q := url.Values{"forge": {"github"}, "fullName": {fullName}, "workflow": {workflow}}

	return srvURL + "/api/v1/checks/scheduled-run/checks?" + q.Encode()
}

type runChecksReply struct {
	Checks []struct {
		Name       string `json:"name"`
		Status     string `json:"status"`
		Conclusion string `json:"conclusion"`
		FailedStep string `json:"failedStep"`
	} `json:"checks"`
	Run struct {
		ID     int64  `json:"id"`
		Status string `json:"status"`
		Commit string `json:"commit"`
	} `json:"run"`
	Reason string `json:"reason"`
}

func getRunChecks(t *testing.T, srvURL string, cookie *http.Cookie) runChecksReply {
	t.Helper()
	req, got := record(t, http.MethodGet, runChecksURL(srvURL, "demo-lab/portal", "nightly.yml"), cookie)
	require.Equal(t, http.StatusOK, got.status, string(got.body))
	validateAgainstSpec(t, req, got)
	var reply runChecksReply
	require.NoError(t, json.Unmarshal(got.body, &reply))

	return reply
}

func TestScheduledRunChecks_ListsEveryJobOfAPassedRun(t *testing.T) {
	t.Parallel()
	source := newRunChecksSource()
	srvURL, cookie := newRunChecksServer(t, source, dashboard.ScheduleRunSuccess)

	reply := getRunChecks(t, srvURL, cookie)

	require.Len(t, reply.Checks, 3)
	assert.Equal(t, "success", reply.Checks[0].Conclusion)
	assert.Equal(t, "failure", reply.Checks[1].Conclusion)
	assert.Equal(t, "Run the tests", reply.Checks[1].FailedStep)
	assert.Equal(t, "skipped", reply.Checks[2].Conclusion)
	assert.EqualValues(t, 41, reply.Run.ID)
	assert.Equal(t, "success", reply.Run.Status)
	require.Len(t, source.runs, 1)
	assert.EqualValues(t, 41, source.runs[0].ID)
	assert.Equal(t, []string{"nightly.yml"}, source.files)
	assert.Equal(t, "demo-lab", source.lastOwner)
	assert.Equal(t, "portal", source.lastName)
}

func TestScheduledRunChecks_KeepsAFinishedRunButNotARunningOne(t *testing.T) {
	t.Parallel()

	for name, tc := range map[string]struct {
		status dashboard.ScheduleRunStatus
		state  dashboard.CheckState
		reads  int
	}{
		"finished":                    {dashboard.ScheduleRunFailure, dashboard.CheckSuccess, 1},
		"running":                     {dashboard.ScheduleRunRunning, dashboard.CheckSuccess, 2},
		"finished, a job still going": {dashboard.ScheduleRunFailure, dashboard.CheckRunning, 2},
	} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()
			source := newRunChecksSource()
			source.checks = []dashboard.Check{{Name: "lint", State: tc.state, JobID: 1, RunID: 41}}
			srvURL, cookie := newRunChecksServer(t, source, tc.status)

			first := getRunChecks(t, srvURL, cookie)
			second := getRunChecks(t, srvURL, cookie)

			assert.Equal(t, first, second)
			assert.Len(t, source.runs, tc.reads)
		})
	}
}

func TestScheduledRunChecks_SaysWhyThereIsNothingToList(t *testing.T) {
	t.Parallel()

	for name, tc := range map[string]struct {
		err    error
		reason string
	}{
		"no jobs": {nil, "This run has no jobs to show."},
		"the run's jobs are gone": {
			&dashboard.ClientError{Kind: dashboard.ForgeErrorNotFound, Err: io.EOF},
			"GitHub has no job list for this run. It may have expired.",
		},
		"too many jobs": {
			&dashboard.RunTooLargeError{Reason: "This run has more jobs than the dashboard can read."},
			"This run has more jobs than the dashboard can read.",
		},
	} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()
			source := newRunChecksSource()
			source.checks, source.checksErr = nil, tc.err
			srvURL, cookie := newRunChecksServer(t, source, dashboard.ScheduleRunFailure)

			reply := getRunChecks(t, srvURL, cookie)

			assert.Empty(t, reply.Checks)
			assert.Equal(t, tc.reason, reply.Reason)
		})
	}
}

func TestScheduledRunChecks_Refusals(t *testing.T) {
	t.Parallel()
	source := newRunChecksSource()
	srvURL, cookie := newRunChecksServer(t, source, dashboard.ScheduleRunFailure)
	getRunChecks(t, srvURL, cookie) // the board is loaded
	source.runs = nil

	for name, tc := range map[string]struct {
		fullName, workflow string
		cookie             *http.Cookie
		status             int
	}{
		"signed out":                {"demo-lab/portal", "nightly.yml", nil, http.StatusUnauthorized},
		"not on the board":          {"demo-lab/elsewhere", "nightly.yml", cookie, http.StatusNotFound},
		"a workflow that never ran": {"demo-lab/portal", "weekly.yml", cookie, http.StatusNotFound},
		"an unknown workflow":       {"demo-lab/portal", "other.yml", cookie, http.StatusNotFound},
		"no workflow":               {"demo-lab/portal", "", cookie, http.StatusBadRequest},
		"no owner":                  {"portal", "nightly.yml", cookie, http.StatusBadRequest},
	} {
		t.Run(name, func(t *testing.T) {
			req, got := record(t, http.MethodGet, runChecksURL(srvURL, tc.fullName, tc.workflow), tc.cookie)

			assert.Equal(t, tc.status, got.status, "%s %s", req.URL, got.body)
		})
	}
	assert.Empty(t, source.runs, "no forge was asked")
}

func TestScheduledRunChecks_AForgeRefusalKeepsAPlainMessage(t *testing.T) {
	t.Parallel()
	source := newRunChecksSource()
	source.checksErr = &dashboard.ClientError{Kind: dashboard.ForgeErrorRateLimited, Err: io.EOF}
	srvURL, cookie := newRunChecksServer(t, source, dashboard.ScheduleRunFailure)

	_, got := record(t, http.MethodGet, runChecksURL(srvURL, "demo-lab/portal", "nightly.yml"), cookie)

	assert.Equal(t, http.StatusTooManyRequests, got.status)
	assert.Contains(t, string(got.body), "the forge is limiting requests")
}

// A rerun keeps the run's id, so what was kept of it must go.
func TestScheduledRunChecks_AreReadAgainAfterARerun(t *testing.T) {
	t.Parallel()
	source := &fakeRerunChecksSource{fakeScheduledRerunSource: newScheduledRerunSource()}
	s, srvURL := newScheduledRerunServer(t, source.fakeScheduledRerunSource, time.Hour, source)
	require.NoError(t, s.store.SaveWorkflowSchedules(t.Context(), dashboard.ForgeGitHub, "demo-lab/portal", "h",
		[]dashboard.WorkflowSchedule{{
			File: "nightly.yml", Name: "nightly", URL: "https://x/nightly.yml",
			State: dashboard.WorkflowActive, Schedules: []dashboard.CronLine{{Cron: "0 3 * * *"}},
		}}, time.Now()))
	require.NoError(t, s.store.SaveScheduledLastRun(t.Context(), dashboard.ForgeGitHub, "demo-lab/portal", "nightly.yml",
		&dashboard.ScheduleRun{ID: 41, Status: dashboard.ScheduleRunFailure, StartedAt: runChecksStarted, FinishedAt: runChecksStarted.Add(time.Minute)},
		time.Now()))

	getRunChecks(t, srvURL, s.cookie)
	getRunChecks(t, srvURL, s.cookie)
	require.Equal(t, 1, source.reads)

	status, raw := postScheduledRerun(t, srvURL, s.cookie, scheduledRerunBody)
	require.Equal(t, http.StatusNoContent, status, raw)
	getRunChecks(t, srvURL, s.cookie)

	assert.Equal(t, 2, source.reads)
}

// Rerunning the default branch can rerun its scheduled run too.
func TestScheduledRunChecks_AreReadAgainAfterADefaultBranchRerun(t *testing.T) {
	t.Parallel()
	source := &fakeBranchRunChecksSource{fakeRunChecksSource: newRunChecksSource()}
	srvURL, cookie := newRunChecksServer(t, source, dashboard.ScheduleRunFailure)
	getRunChecks(t, srvURL, cookie)
	getRunChecks(t, srvURL, cookie)
	require.Len(t, source.runs, 1)

	status, body := postMainBranchRerun(t, srvURL, cookie, `{"forge":"github","fullName":"demo-lab/portal"}`)
	require.Equal(t, http.StatusNoContent, status, body)
	getRunChecks(t, srvURL, cookie)

	assert.Len(t, source.runs, 2)
}

// fakeBranchRunChecksSource is a run checks source whose tracked repository
// also has a default branch row that can be rerun.
type fakeBranchRunChecksSource struct{ *fakeRunChecksSource }

func (f *fakeBranchRunChecksSource) Fetch(ctx context.Context) dashboard.Result {
	res := f.fakeRunChecksSource.Fetch(ctx)
	res.MainBranches = []dashboard.MainBranch{{Forge: f.forge, FullName: "demo-lab/portal", Branch: "main", Status: dashboard.MainBranchFailed}}

	return res
}

func (f *fakeBranchRunChecksSource) RerunFailedDefaultBranchChecks(context.Context, string, string, string) error {
	return nil
}

type fakeRerunChecksSource struct {
	*fakeScheduledRerunSource
	reads int
}

func (f *fakeRerunChecksSource) RunChecks(context.Context, string, string, dashboard.ScheduleRun, string) ([]dashboard.Check, error) {
	f.reads++

	return finishedChecks(), nil
}

func TestMCP_GetScheduledRunChecks(t *testing.T) {
	t.Parallel()
	source := newRunChecksSource()
	srvURL, cookie := newRunChecksServer(t, source, dashboard.ScheduleRunSuccess)
	session := connectMCP(t, srvURL, createAPIToken(t, srvURL, cookie))

	res, err := session.CallTool(t.Context(), &mcp.CallToolParams{
		Name:      "get_scheduled_run_checks",
		Arguments: map[string]any{"forge": "github", "fullName": "demo-lab/portal", "workflow": "nightly.yml"},
	})

	require.NoError(t, err)
	require.False(t, res.IsError)
	raw, err := json.Marshal(res.StructuredContent)
	require.NoError(t, err)
	var reply runChecksReply
	require.NoError(t, json.Unmarshal(raw, &reply))
	assert.Len(t, reply.Checks, 3)
	assert.EqualValues(t, 41, reply.Run.ID)
}
