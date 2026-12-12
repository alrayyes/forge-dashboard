package forgejo_test

import (
	"fmt"
	"net/http"
	"net/http/httptest"
	"strconv"
	"sync/atomic"
	"testing"

	"github.com/alrayyes/forge-dashboard/internal/dashboard"
	"github.com/alrayyes/forge-dashboard/internal/forgejo"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

// successes is n jobs that passed.
func successes(n int) []string {
	states := make([]string, n)
	for i := range states {
		states[i] = "success"
	}

	return states
}

// A forge that ignores the page parameter answers the first page again, so the
// jobs past it were never read. That list isn't final and must not be kept, or
// every later poll would be served the part we saw.
func TestListOpenPullRequests_AListFromAForgeThatIgnoresPagingIsNotKept(t *testing.T) {
	t.Parallel()
	f := cancelledPassing("cancelled")
	f.jobs[12] = successes(60)
	f.jobNames = map[int][]string{12: {"other"}} // not where the status says: the whole run is read
	f.ignorePaging = true
	s := f.serve(t)

	s.pullRequest(t)
	s.pullRequest(t)

	// Each poll walks two pages, the first and the repeat that ends it: the
	// list was not kept, and the status's page is the walk's first.
	assert.EqualValues(t, 4, s.jobReads.Load())
}

// The status says where its job is, so only the page holding that position is
// read.
func TestListOpenPullRequests_OnlyThePageHoldingTheStatusJobIsRead(t *testing.T) {
	t.Parallel()
	f := cancelledPassing("cancelled")
	states := successes(120)
	states[105] = "cancelled"
	f.jobs[12] = states
	f.statuses[1] = jobStatus("failure", "pr-title / shard-105 (pull_request_target)", 2, 105)
	s := f.serve(t)

	got := s.pullRequest(t)

	assert.Equal(t, dashboard.CheckCounts{Passed: 1, Cancelled: 1}, got.Checks)
	assert.EqualValues(t, 1, s.jobReads.Load())
}

// The job at the position is not the one the status names: the rest of the run
// is read to look for it by name.
func TestListOpenPullRequests_AJobNotAtItsPositionIsFoundByName(t *testing.T) {
	t.Parallel()
	f := cancelledPassing("cancelled")
	f.statuses[1] = jobStatus("failure", "pr-title / lint (pull_request_target)", 2, 0)
	f.jobs[12] = []string{"success", "cancelled"}
	f.jobNames = map[int][]string{12: {"check", "lint"}}

	got := f.pullRequest(t)

	assert.Equal(t, dashboard.CheckCounts{Passed: 1, Cancelled: 1}, got.Checks)
}

// Two jobs of one name leave the status unexcused: nothing says which it is.
func TestListOpenPullRequests_ANameThatTwoJobsShareExcusesNothing(t *testing.T) {
	t.Parallel()
	f := cancelledPassing("cancelled")
	f.statuses[1] = jobStatus("failure", "pr-title / lint (pull_request_target)", 2, 0)
	f.jobs[12] = []string{"success", "cancelled", "failure"}
	f.jobNames = map[int][]string{12: {"check", "lint", "lint"}}

	got := f.pullRequest(t)

	assert.Equal(t, dashboard.CheckCounts{Passed: 1, Failed: 1}, got.Checks)
}

// A run past the walk's limit still gives the jobs read so far, rather than
// none: its running job is counted, and so are the queued jobs read beside it
// that have no status yet (#4238): the walk reads 1,000 jobs, one of them running.
func TestListOpenPullRequests_ARunWithOverAThousandJobsStillCountsItsFirstPage(t *testing.T) {
	t.Parallel()
	states := make([]string, 1100)
	for i := range states {
		states[i] = "waiting"
	}
	states[0] = "running"
	f := forge{
		statuses: []map[string]string{jobStatus("pending", "ci / test (pull_request)", 1, 0)},
		runs:     []map[string]any{actionsRun(11, 1, "running", map[string]any{"stopped": "0001-01-01T00:00:00Z"})},
		jobs:     map[int][]string{11: states},
	}

	got := f.pullRequest(t)

	assert.Equal(t, dashboard.CheckCounts{Running: 1, Waiting: 999, Queued: 999}, got.Checks, fmt.Sprint(got.Checks))
}

// A rerun must not report success for a run whose failed job it never saw:
// the walk gives up at 1,000 jobs, and the failure sits past them.
func TestRerunFailedChecks_AFailedJobPastTheJobsReadIsAnErrorNotAPass(t *testing.T) {
	t.Parallel()
	mux := http.NewServeMux()
	mux.HandleFunc("/api/v1/repos/alrayyes/a/pulls/5", func(w http.ResponseWriter, _ *http.Request) {
		writeJSON(t, w, map[string]any{"number": 5, "head": map[string]string{"sha": "cafef00d"}})
	})
	mux.HandleFunc("/api/v1/repos/alrayyes/a/actions/runs", func(w http.ResponseWriter, _ *http.Request) {
		writeJSON(t, w, map[string]any{"workflow_runs": []map[string]any{{"id": 42, "status": "failure"}}})
	})
	mux.HandleFunc("GET /api/v1/repos/alrayyes/a/actions/runs/42/jobs", func(w http.ResponseWriter, r *http.Request) {
		page, _ := strconv.Atoi(r.URL.Query().Get("page"))
		jobs := []map[string]any{}
		for i := (page - 1) * 50; i < min(page*50, 1100); i++ {
			status := "success"
			if i == 1050 {
				status = "failure"
			}
			jobs = append(jobs, job(i+1, status))
		}
		writeJSON(t, w, jobs)
	})
	srv := httptest.NewServer(mux)
	t.Cleanup(srv.Close)

	err := forgejo.NewClient(srv.URL, "test-token", "").RerunFailedChecks(t.Context(), "alrayyes", "a", 5)

	require.Error(t, err)
	assert.NotEqual(t, "no failed job to rerun on this pull request", dashboard.ForgeMessage(err))
}

// The job at the status's position is another one and the named job sits on a
// later page: the whole run is read and the job found by its name.
func TestListOpenPullRequests_AJobOnAnotherPageThanItsPositionIsFoundByName(t *testing.T) {
	t.Parallel()
	f := cancelledPassing("cancelled")
	states := successes(120)
	states[105] = "cancelled"
	f.jobs[12] = states
	f.jobNames = map[int][]string{12: {"other"}}
	f.statuses[1] = jobStatus("failure", "pr-title / job105 (pull_request_target)", 2, 0)
	names := make([]string, 106)
	for i := range names {
		names[i] = fmt.Sprintf("job%d", i)
	}
	names[0] = "other"
	f.jobNames[12] = names

	got := f.pullRequest(t)

	assert.Equal(t, dashboard.CheckCounts{Passed: 1, Cancelled: 1}, got.Checks)
}

// A run still going with one failed job and one running: the row needs its jobs
// to tell a cancelled failure from a real one and to tell running from waiting,
// and asks the forge once.
func TestListOpenPullRequests_ARunningRunsJobsAreReadOnceForTheRow(t *testing.T) {
	t.Parallel()
	f := forge{
		statuses: []map[string]string{
			jobStatus("failure", "ci / lint (pull_request)", 1, 0),
			jobStatus("pending", "ci / test (pull_request)", 1, 1),
		},
		runs: []map[string]any{actionsRun(11, 1, "running", map[string]any{"stopped": "0001-01-01T00:00:00Z"})},
		jobs: map[int][]string{11: {"failure", "running"}},
	}
	s := f.serve(t)

	got := s.pullRequest(t)

	assert.Equal(t, dashboard.CheckCounts{Running: 1, Failed: 1}, got.Checks)
	assert.EqualValues(t, 1, s.jobReads.Load())
}

// The share ends with the row: a second poll of a run still going reads again,
// or it would show the first poll's states for as long as the run goes.
func TestListOpenPullRequests_ARunningRunsJobsAreReadAgainOnTheNextPoll(t *testing.T) {
	t.Parallel()
	f := forge{
		statuses: []map[string]string{
			jobStatus("failure", "ci / lint (pull_request)", 1, 0),
			jobStatus("pending", "ci / test (pull_request)", 1, 1),
		},
		runs: []map[string]any{actionsRun(11, 1, "running", map[string]any{"stopped": "0001-01-01T00:00:00Z"})},
		jobs: map[int][]string{11: {"failure", "running"}},
	}
	s := f.serve(t)

	s.pullRequest(t)
	s.pullRequest(t)

	assert.EqualValues(t, 2, s.jobReads.Load())
}

func TestRerunFailedChecks_AJobListThatCannotBeReadSendsNothing(t *testing.T) {
	t.Parallel()
	var reads atomic.Int32
	mux := http.NewServeMux()
	mux.HandleFunc("/api/v1/repos/alrayyes/a/pulls/5", func(w http.ResponseWriter, _ *http.Request) {
		writeJSON(t, w, map[string]any{"number": 5, "head": map[string]string{"sha": "cafef00d"}})
	})
	mux.HandleFunc("/api/v1/repos/alrayyes/a/actions/runs", func(w http.ResponseWriter, _ *http.Request) {
		writeJSON(t, w, map[string]any{"workflow_runs": []map[string]any{{"id": 42, "status": "failure"}}})
	})
	// A failed run is not read while finding it, so this is the rerun's own read.
	mux.HandleFunc("GET /api/v1/repos/alrayyes/a/actions/runs/42/jobs", func(w http.ResponseWriter, _ *http.Request) {
		reads.Add(1)
		http.Error(w, "boom", http.StatusInternalServerError)
	})
	srv := httptest.NewServer(mux)
	t.Cleanup(srv.Close)

	err := forgejo.NewClient(srv.URL, "test-token", "").RerunFailedChecks(t.Context(), "alrayyes", "a", 5)

	require.Error(t, err)
	assert.Positive(t, reads.Load())
	assert.False(t, dashboard.Sent(err), "no job was asked to rerun")
}

func TestAddLabel_ALabelTheRepoLacksSendsNothing(t *testing.T) {
	t.Parallel()
	mux := http.NewServeMux()
	mux.HandleFunc("/api/v1/repos/alrayyes/a/labels", func(w http.ResponseWriter, _ *http.Request) {
		writeJSON(t, w, []map[string]any{})
	})
	srv := httptest.NewServer(mux)
	t.Cleanup(srv.Close)

	err := forgejo.NewClient(srv.URL, "test-token", "").AddLabel(t.Context(), "alrayyes", "a", 5, "rebase")

	require.Error(t, err)
	assert.False(t, dashboard.Sent(err), "no label was put on the pull request")
}
