package forgejo_test

import (
	"fmt"
	"testing"

	"github.com/alrayyes/forge-dashboard/internal/dashboard"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

// A newer run of a workflow, started by the same event, replaces the older one
// on a pull request's head, as it does on a default branch. What the forge's
// latest status for a context still points at stays: the forge counts it.

// ciRun is run number of ci.yaml on the head commit, with id 10 plus its number.
func ciRun(number int, status string, extra map[string]any) map[string]any {
	run := actionsRun(10+number, number, status, extra)
	if _, named := extra["workflow_id"]; !named {
		run["workflow_id"] = "ci.yaml"
	}

	return run
}

// listed is each check the dialog lists, as "<run id> <name> <state>".
func (s served) listed(t *testing.T) []string {
	t.Helper()
	checks, err := s.client.ListChecks(t.Context(), "alrayyes", "a", 12)
	require.NoError(t, err)

	out := make([]string, 0, len(checks))
	for _, c := range checks {
		out = append(out, fmt.Sprintf("%d %s %s", c.RunID, c.Name, c.State))
	}

	return out
}

func TestListChecks_ReplacedRuns(t *testing.T) {
	t.Parallel()

	lintOf := func(state string, number int) map[string]string {
		return jobStatus(state, "ci / lint (pull_request)", number, 0)
	}
	e2eOf := func(state string, number int) map[string]string {
		return jobStatus(state, "ci / e2e (pull_request)", number, 1)
	}

	tests := []struct {
		name string
		f    forge
		want []string
	}{
		{
			name: "a newer passing run replaces an older failed one",
			f: forge{
				statuses: []map[string]string{lintOf("success", 2), e2eOf("success", 2)},
				runs:     []map[string]any{ciRun(2, "success", nil), ciRun(1, "failure", nil)},
				jobs:     map[int][]string{11: {"failure", "failure"}, 12: {"success", "success"}},
			},
			want: []string{"12 lint success", "12 e2e success"},
		},
		{
			name: "runs started by different events are both kept",
			f: forge{
				statuses: []map[string]string{
					jobStatus("failure", "ci / lint (push)", 1, 0),
					lintOf("success", 2),
				},
				runs: []map[string]any{ciRun(2, "success", nil), ciRun(1, "failure", map[string]any{"event": "push"})},
				jobs: map[int][]string{11: {"failure"}, 12: {"success"}},
			},
			want: []string{"12 lint success", "11 lint failure"},
		},
		{
			name: "the event the workflow names tells runs apart, not the webhook's",
			f: forge{
				statuses: []map[string]string{lintOf("success", 2)},
				runs: []map[string]any{
					ciRun(2, "success", map[string]any{"event": "pull_request_sync", "trigger_event": "pull_request"}),
					ciRun(1, "failure", map[string]any{"trigger_event": "pull_request"}),
				},
				jobs: map[int][]string{11: {"failure"}, 12: {"success"}},
			},
			want: []string{"12 lint success"},
		},
		{
			name: "a job the newer run did not report stays",
			f: forge{
				statuses: []map[string]string{lintOf("success", 2), e2eOf("failure", 1)},
				runs:     []map[string]any{ciRun(2, "success", nil), ciRun(1, "failure", nil)},
				jobs:     map[int][]string{11: {"failure", "failure"}, 12: {"success"}},
			},
			want: []string{"12 lint success", "11 e2e failure"},
		},
		{
			name: "a newer run with no jobs yet leaves what the statuses still say",
			f: forge{
				statuses: []map[string]string{lintOf("failure", 1)},
				runs:     []map[string]any{ciRun(2, "waiting", nil), ciRun(1, "failure", nil)},
				jobs:     map[int][]string{11: {"failure"}, 12: {}},
			},
			want: []string{"12 ci queued", "11 lint failure"},
		},
		{
			name: "a newer run of skipped jobs replaces what its statuses replaced",
			f: forge{
				statuses: []map[string]string{lintOf("skipped", 2)},
				runs:     []map[string]any{ciRun(2, "skipped", nil), ciRun(1, "failure", nil)},
				jobs:     map[int][]string{11: {"failure"}, 12: {"skipped"}},
			},
			want: []string{"12 lint skipped"},
		},
		{
			name: "a newer cancelled run replaces nothing",
			f: forge{
				statuses: []map[string]string{lintOf("failure", 2)},
				runs:     []map[string]any{ciRun(2, "cancelled", nil), ciRun(1, "failure", nil)},
				jobs:     map[int][]string{11: {"failure"}, 12: {"cancelled"}},
			},
			want: []string{"12 lint cancelled", "11 job0 failure"},
		},
		{
			name: "the ref after a workflow file is no part of its name",
			f: forge{
				statuses: []map[string]string{lintOf("success", 2)},
				runs: []map[string]any{
					ciRun(2, "success", map[string]any{"workflow_id": "ci.yaml@refs/pull/12/head"}),
					ciRun(1, "failure", map[string]any{"workflow_id": "ci.yaml@refs/heads/main"}),
				},
				jobs: map[int][]string{11: {"failure"}, 12: {"success"}},
			},
			want: []string{"12 lint success"},
		},
		{
			name: "statuses read only in part replace nothing",
			f: forge{
				statuses:      []map[string]string{lintOf("success", 2)},
				runs:          []map[string]any{ciRun(2, "success", nil), ciRun(1, "failure", nil)},
				jobs:          map[int][]string{11: {"failure"}, 12: {"success"}},
				partialStatus: true,
			},
			want: []string{"12 lint success", "11 job0 failure"},
		},
		{
			name: "a replaced run with no jobs gets no queued stand-in",
			f: forge{
				statuses: []map[string]string{lintOf("success", 2), e2eOf("pending", 1)},
				runs:     []map[string]any{ciRun(2, "success", nil), ciRun(1, "waiting", nil)},
				jobs:     map[int][]string{11: {}, 12: {"success"}},
			},
			want: []string{"12 lint success"},
		},
		{
			name: "another workflow file replaces nothing",
			f: forge{
				statuses: []map[string]string{lintOf("success", 2)},
				runs: []map[string]any{
					ciRun(2, "success", nil),
					ciRun(1, "failure", map[string]any{"workflow_id": "nightly.yaml"}),
				},
				jobs: map[int][]string{11: {"failure"}, 12: {"success"}},
			},
			want: []string{"12 lint success", "11 job0 failure"},
		},
	}

	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			t.Parallel()

			assert.Equal(t, tt.want, tt.f.serve(t).listed(t))
		})
	}
}

// The unstatused jobs of a replaced run that is still going are no wait, even
// when a status still points at another of its jobs, and don't leave the row's
// counts looking unfinished.
func TestListOpenPullRequests_AReplacedRunStillGoingAddsNoWaitingJobs(t *testing.T) {
	t.Parallel()

	tests := []struct {
		name     string
		statuses []map[string]string
		passed   int
	}{
		{
			name:     "no status points at it",
			statuses: []map[string]string{jobStatus("success", "ci / lint (pull_request)", 2, 0)},
			passed:   1,
		},
		{
			name: "a status points at one of its jobs",
			statuses: []map[string]string{
				jobStatus("success", "ci / lint (pull_request)", 2, 0),
				jobStatus("success", "ci / docs (pull_request)", 1, 0),
			},
			passed: 2,
		},
	}

	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			t.Parallel()
			f := forge{
				statuses: tt.statuses,
				runs:     []map[string]any{ciRun(2, "success", nil), ciRun(1, "running", nil)},
				jobs:     map[int][]string{11: {"success", "waiting"}, 12: {"success"}},
				state:    "success",
			}

			got := f.pullRequest(t)

			assert.Equal(t, dashboard.CheckCounts{Passed: tt.passed}, got.Checks)
			assert.Equal(t, dashboard.CISuccess, got.CI)
			assert.False(t, got.ChecksIncomplete)
		})
	}
}

// With statuses read only in part nothing is replaced, so the older run's
// queued job is still a wait.
func TestListOpenPullRequests_StatusesReadInPartReplaceNothing(t *testing.T) {
	t.Parallel()

	f := forge{
		statuses:      []map[string]string{jobStatus("success", "ci / docs (pull_request)", 1, 0)},
		runs:          []map[string]any{ciRun(2, "success", nil), ciRun(1, "running", nil)},
		jobs:          map[int][]string{11: {"success", "waiting"}, 12: {"success"}},
		state:         "success",
		partialStatus: true,
	}

	got := f.pullRequest(t)

	assert.Equal(t, dashboard.CheckCounts{Waiting: 1, Queued: 1}, got.Checks)
}

// A job of a replaced run with a status does not let the run's other running
// jobs take a wait that is not theirs.
func TestListOpenPullRequests_AReplacedRunsUnstatusedRunningJobIsNotCounted(t *testing.T) {
	t.Parallel()

	f := forge{
		statuses: []map[string]string{
			jobStatus("success", "ci / docs (pull_request)", 1, 0),
			jobStatus("pending", "ci / lint (pull_request)", 2, 0),
		},
		runs:  []map[string]any{ciRun(2, "running", nil), ciRun(1, "running", nil)},
		jobs:  map[int][]string{11: {"success", "running"}, 12: {"waiting"}},
		state: "pending",
	}

	got := f.pullRequest(t)

	assert.Equal(t, dashboard.CheckCounts{Passed: 1, Waiting: 1, Queued: 1}, got.Checks)
}

// A pull request run takes the place of the push run of the same commit. One
// that was replaced and that no status names does not.
func TestListOpenPullRequests_AReplacedRunHidesNoPushRun(t *testing.T) {
	t.Parallel()

	f := forge{
		statuses: []map[string]string{jobStatus("pending", "ci / lint (push)", 3, 0)},
		runs: []map[string]any{
			ciRun(3, "running", map[string]any{"event": "push"}),
			ciRun(2, "waiting", nil),
			ciRun(1, "running", nil),
		},
		jobs:  map[int][]string{11: {"running"}, 12: {}, 13: {"running"}},
		state: "pending",
	}

	got := f.pullRequest(t)

	assert.Equal(t, dashboard.CheckCounts{Running: 1}, got.Checks)
}

// A running job of a replaced run counts as running only where a status still
// points at it: another job's pending status is not it.
func TestListOpenPullRequests_AReplacedRunsRunningJobDoesNotTakeAnothersWait(t *testing.T) {
	t.Parallel()

	f := forge{
		statuses: []map[string]string{jobStatus("pending", "ci / lint (pull_request)", 2, 0)},
		runs:     []map[string]any{ciRun(2, "running", nil), ciRun(1, "running", nil)},
		jobs:     map[int][]string{11: {"running"}, 12: {"waiting"}},
		state:    "pending",
	}

	got := f.pullRequest(t)

	assert.Equal(t, dashboard.CheckCounts{Waiting: 1, Queued: 1}, got.Checks)
}

// A replaced run's job the forge still reports as pending is still counted.
func TestListOpenPullRequests_AReplacedRunsStandingRunningJobStillCounts(t *testing.T) {
	t.Parallel()

	f := forge{
		statuses: []map[string]string{jobStatus("pending", "ci / lint (pull_request)", 1, 0)},
		runs:     []map[string]any{ciRun(2, "waiting", nil), ciRun(1, "running", nil)},
		jobs:     map[int][]string{11: {"running"}, 12: {}},
		state:    "pending",
	}

	got := f.pullRequest(t)

	assert.Equal(t, dashboard.CheckCounts{Running: 1}, got.Checks)
}

func replacedFailure(statuses ...map[string]string) *rerunServer {
	run := func(number int, status string) map[string]any {
		return map[string]any{
			"id": 10 + number, "index_in_repo": number, "status": status,
			"workflow_id": "ci.yaml", "event": "pull_request",
		}
	}
	s := &rerunServer{runs: []map[string]any{run(2, "success"), run(1, "failure")}, statuses: statuses}
	s.jobs = map[int][]map[string]any{
		11: {job(1, "failure"), job(2, "failure")},
		12: {job(3, "success")},
	}

	return s
}

func TestRerunFailedChecks_LeavesAReplacedRunAlone(t *testing.T) {
	t.Parallel()
	s := replacedFailure(jobStatus("success", "ci / job-3 (pull_request)", 2, 0))
	client := s.start(t)

	probe := client.CanRerunFailedChecks(t.Context(), "alrayyes", "a", 5)
	err := client.RerunFailedChecks(t.Context(), "alrayyes", "a", 5)

	assert.Equal(t, "no failed job to rerun on this pull request", dashboard.ForgeMessage(probe))
	assert.Equal(t, "no failed job to rerun on this pull request", dashboard.ForgeMessage(err))
	assert.Empty(t, s.rerunsSeen())
}

func TestRerunFailedChecks_RerunsOnlyTheJobsOfAReplacedRunThatStillStand(t *testing.T) {
	t.Parallel()
	s := replacedFailure(
		jobStatus("success", "ci / job-3 (pull_request)", 2, 0),
		jobStatus("failure", "ci / job-2 (pull_request)", 1, 1),
	)

	require.NoError(t, s.start(t).RerunFailedChecks(t.Context(), "alrayyes", "a", 5))

	assert.Equal(t, []string{"2"}, s.rerunsSeen())
}

// Without the statuses there is no telling what still counts, so nothing is
// restarted on a guess, and the answer is why they could not be read.
func TestRerunFailedChecks_AReplacedRunWithUnreadableStatuses_IsAnError(t *testing.T) {
	t.Parallel()
	s := replacedFailure()
	s.statuses = nil

	err := s.start(t).RerunFailedChecks(t.Context(), "alrayyes", "a", 5)

	var clientErr *dashboard.ClientError
	require.ErrorAs(t, err, &clientErr)
	assert.Equal(t, dashboard.ForgeErrorNotFound, clientErr.Kind)
	assert.Empty(t, s.rerunsSeen())
}

func TestRerunFailedChecks_StatusesReadInPartReplaceNothing(t *testing.T) {
	t.Parallel()
	s := replacedFailure(jobStatus("success", "ci / job-3 (pull_request)", 2, 0))
	s.partialStatus = true

	require.NoError(t, s.start(t).RerunFailedChecks(t.Context(), "alrayyes", "a", 5))

	assert.Equal(t, []string{"1", "2"}, s.rerunsSeen())
}

// A status that points at a job without saying it failed does not restart it.
func TestRerunFailedChecks_AReplacedRunsStandingJobThatDidNotFailStays(t *testing.T) {
	t.Parallel()
	s := replacedFailure(
		jobStatus("success", "ci / job-1 (pull_request)", 1, 0),
		jobStatus("failure", "ci / job-2 (pull_request)", 1, 1),
	)

	require.NoError(t, s.start(t).RerunFailedChecks(t.Context(), "alrayyes", "a", 5))

	assert.Equal(t, []string{"2"}, s.rerunsSeen())
}
