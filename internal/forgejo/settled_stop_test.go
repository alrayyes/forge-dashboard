package forgejo_test

import (
	"net/http"
	"net/http/httptest"
	"strconv"
	"sync/atomic"
	"testing"
	"time"

	"github.com/alrayyes/forge-dashboard/internal/dashboard"
	"github.com/alrayyes/forge-dashboard/internal/forgejo"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

const (
	runStarted = "2026-10-10T09:00:00Z"
	runStopped = "2026-10-10T09:05:00Z"
	// notStopped is what Forgejo sends for a run that has no end yet.
	notStopped = "1970-01-01T00:00:00Z"
)

// endedSinceListed plays Forgejo for alrayyes/a when its runs end between the
// two reads: the runs list still calls each running, their jobs have all
// passed (named as Forgejo names them, with no times), and the route that
// reads one run answers as one says.
type endedSinceListed struct {
	runs int
	// over makes the runs list already say each run has ended.
	over bool
	// one is a run as read on its own, nil for a 404.
	one   func(id int) map[string]any
	reads atomic.Int32
}

func endedRun(id int) map[string]any {
	return actionRun(id, "main", "cafef00d", "success", runStarted, runStopped)
}

func (f *endedSinceListed) client(t *testing.T) *forgejo.Client {
	t.Helper()
	mux := http.NewServeMux()
	mux.HandleFunc("GET /api/v1/repos/alrayyes/a", func(w http.ResponseWriter, _ *http.Request) {
		writeJSON(t, w, map[string]any{"name": "a", "default_branch": "main"})
	})
	mux.HandleFunc("GET /api/v1/repos/alrayyes/a/actions/runs", func(w http.ResponseWriter, _ *http.Request) {
		var listed []map[string]any
		for id := 1; id <= f.runs; id++ {
			run := actionRun(id, "main", "cafef00d", "running", runStarted, notStopped)
			if f.over {
				run = endedRun(id)
			}
			run["workflow_id"] = strconv.Itoa(id) + ".yaml"
			listed = append(listed, run)
		}
		writeJSON(t, w, map[string]any{"total_count": len(listed), "workflow_runs": listed})
	})
	mux.HandleFunc("GET /api/v1/repos/alrayyes/a/actions/runs/{run}/jobs", func(w http.ResponseWriter, r *http.Request) {
		id, _ := strconv.Atoi(r.PathValue("run"))
		job := forgejoJob(100+id, "success", 1)
		job["run_id"] = id
		writeJSON(t, w, []map[string]any{job})
	})
	mux.HandleFunc("GET /api/v1/repos/alrayyes/a/actions/runs/{run}", func(w http.ResponseWriter, r *http.Request) {
		f.reads.Add(1)
		id, _ := strconv.Atoi(r.PathValue("run"))
		if f.one == nil {
			w.WriteHeader(http.StatusNotFound)
			writeJSON(t, w, map[string]any{"message": "run not found"})

			return
		}
		writeJSON(t, w, f.one(id))
	})
	srv := httptest.NewServer(mux)
	t.Cleanup(srv.Close)

	return forgejo.NewClient(srv.URL, "test-token", "")
}

func (f *endedSinceListed) row(t *testing.T) dashboard.MainBranch {
	t.Helper()
	row, err := f.client(t).ReadMainBranch(t.Context(), dashboard.RepoRef{
		FullName: "alrayyes/a", Owner: "alrayyes", Name: "a", DefaultBranch: "main",
	})
	require.NoError(t, err)

	return row
}

func TestReadMainBranch_ARunSettledFromItsJobsKeepsItsFinishTimeAndDuration(t *testing.T) {
	t.Parallel()

	f := &endedSinceListed{runs: 1, one: endedRun}

	row := f.row(t)

	assert.Equal(t, dashboard.MainBranchPassed, row.Status)
	require.NotNil(t, row.FinishedAt)
	assert.Equal(t, runStopped, row.FinishedAt.UTC().Format(time.RFC3339))
	require.NotNil(t, row.DurationSeconds)
	assert.Equal(t, 300, *row.DurationSeconds)
}

func TestListDefaultBranchChecks_ARunSettledFromItsJobsSaysWhenItFinished(t *testing.T) {
	t.Parallel()

	f := &endedSinceListed{runs: 1, one: endedRun}

	checks, err := f.client(t).ListDefaultBranchChecks(t.Context(), "alrayyes", "a")

	require.NoError(t, err)
	require.Len(t, checks, 1)
	require.NotNil(t, checks[0].Run)
	require.NotNil(t, checks[0].Run.CompletedAt)
	assert.Equal(t, runStopped, checks[0].Run.CompletedAt.UTC().Format(time.RFC3339))
}

func TestReadMainBranch_ASettledRunWithNoStopTimeToReadHasNone(t *testing.T) {
	t.Parallel()

	for name, one := range map[string]func(int) map[string]any{
		"no route": nil,
		"still running": func(id int) map[string]any {
			return actionRun(id, "main", "cafef00d", "running", runStarted, notStopped)
		},
		"running again": func(id int) map[string]any {
			return actionRun(id, "main", "cafef00d", "running", runStarted, runStopped)
		},
		"no stop time": func(id int) map[string]any {
			return actionRun(id, "main", "cafef00d", "success", runStarted, notStopped)
		},
	} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()

			row := (&endedSinceListed{runs: 1, one: one}).row(t)

			assert.Equal(t, dashboard.MainBranchPassed, row.Status)
			assert.Nil(t, row.FinishedAt)
			assert.Nil(t, row.DurationSeconds)
		})
	}
}

func TestReadMainBranch_ReadsAtMostFiveSettledRuns(t *testing.T) {
	t.Parallel()

	f := &endedSinceListed{runs: 7, one: endedRun}

	f.row(t)

	assert.EqualValues(t, 5, f.reads.Load())
}

func TestReadMainBranch_AFailedRunReadAsksNoMore(t *testing.T) {
	t.Parallel()

	f := &endedSinceListed{runs: 3}

	f.row(t)

	assert.EqualValues(t, 1, f.reads.Load())
}

func TestReadMainBranch_ARunTheListSaysIsOverIsNotReadAgain(t *testing.T) {
	t.Parallel()

	f := &endedSinceListed{runs: 1, over: true, one: endedRun}

	row := f.row(t)

	require.NotNil(t, row.FinishedAt)
	assert.Zero(t, f.reads.Load())
}
