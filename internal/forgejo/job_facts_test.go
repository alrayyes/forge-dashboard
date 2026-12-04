package forgejo_test

import (
	"io"
	"maps"
	"net/http"
	"net/http/httptest"
	"slices"
	"strconv"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/alrayyes/forge-dashboard/internal/dashboard"
	"github.com/alrayyes/forge-dashboard/internal/forgejo"
	"github.com/alrayyes/forge-dashboard/internal/requestlog"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

// forgejoJobs plays Forgejo 17 for alrayyes/a, under the names it sends: pull
// request 5 and the default branch both sit on commit cafef00d, which has run
// 42. The job list is a bare array whose jobs name their attempt as "attempt"
// and carry no times and no steps. Only the one-job route has steps.
type forgejoJobs struct {
	mu   sync.Mutex
	jobs []map[string]any
	// single is the one-job route's answer by job id; a missing id is a 404.
	single map[int]map[string]any
	// singleStatus makes the one-job route answer that status instead.
	singleStatus int
	// broken is a status the one-job route answers for a job id, and hang the
	// ids it never answers.
	broken map[int]int
	hang   map[int]bool
	logs   map[int]string
	run    map[string]any
	// reads is the job ids asked for on the one-job route, in order.
	reads    []int
	logReads int
}

// forgejoJob is a job as the list route sends it.
func forgejoJob(id int, status string, attempt int) map[string]any {
	// A job no runner picked up has no task.
	task := 0
	if attempt > 0 && status != "blocked" {
		task = 1000 + id
	}

	return map[string]any{
		"id": id, "run_id": 42, "attempt": attempt, "task_id": task, "name": "job-" + strconv.Itoa(id), "status": status,
		"html_url": "https://forge.example/alrayyes/a/actions/runs/7/jobs/0/attempt/" + strconv.Itoa(max(attempt, 1)),
	}
}

// withSteps is job as the one-job route answers it: "Set up job" starts when
// the attempt did and "Complete job" stops when it did. An empty time is null.
func withSteps(job map[string]any, started, stopped string) map[string]any {
	optional := func(s string) any {
		if s == "" {
			return nil
		}

		return s
	}
	out := maps.Clone(job)
	out["steps"] = []map[string]any{
		{"number": 0, "name": "Set up job", "status": "success", "started": optional(started), "stopped": optional(started)},
		{"number": 1, "name": "make", "status": job["status"], "started": optional(started), "stopped": optional(stopped)},
		{"number": 2, "name": "Complete job", "status": job["status"], "started": optional(stopped), "stopped": optional(stopped)},
	}

	return out
}

func (f *forgejoJobs) client(t *testing.T, recorder ...requestlog.Recorder) *forgejo.Client {
	t.Helper()
	if f.run == nil {
		f.run = actionRun(42, "main", "cafef00d", "failure", "2026-10-10T09:00:00Z", "2026-10-10T09:05:00Z")
	}
	listed := f.run
	mux := http.NewServeMux()
	mux.HandleFunc("GET /api/v1/repos/alrayyes/a", func(w http.ResponseWriter, _ *http.Request) {
		writeJSON(t, w, map[string]any{"name": "a", "default_branch": "main"})
	})
	mux.HandleFunc("GET /api/v1/repos/alrayyes/a/pulls/5", func(w http.ResponseWriter, _ *http.Request) {
		writeJSON(t, w, map[string]any{"number": 5, "head": map[string]string{"sha": "cafef00d"}})
	})
	mux.HandleFunc("GET /api/v1/repos/alrayyes/a/actions/runs", func(w http.ResponseWriter, _ *http.Request) {
		writeJSON(t, w, map[string]any{"total_count": 1, "workflow_runs": []map[string]any{listed}})
	})
	mux.HandleFunc("GET /api/v1/repos/alrayyes/a/actions/runs/42/jobs", func(w http.ResponseWriter, _ *http.Request) {
		f.mu.Lock()
		defer f.mu.Unlock()
		writeJSON(t, w, f.jobs)
	})
	mux.HandleFunc("GET /api/v1/repos/alrayyes/a/actions/jobs/{job}", f.oneJob(t))
	mux.HandleFunc("GET /api/v1/repos/alrayyes/a/actions/jobs/{job}/logs", f.log)
	srv := httptest.NewServer(mux)
	t.Cleanup(srv.Close)

	return forgejo.NewClient(srv.URL, "test-token", "", recorder...)
}

func (f *forgejoJobs) oneJob(t *testing.T) http.HandlerFunc {
	t.Helper()

	return func(w http.ResponseWriter, r *http.Request) {
		id, _ := strconv.Atoi(r.PathValue("job"))
		f.mu.Lock()
		f.reads = append(f.reads, id)
		if f.hang[id] {
			f.mu.Unlock()
			<-r.Context().Done()

			return
		}
		defer f.mu.Unlock()
		body, ok := f.single[id]
		switch {
		case f.broken[id] != 0:
			w.WriteHeader(f.broken[id])
		case f.singleStatus != 0:
			w.WriteHeader(f.singleStatus)
		case !ok:
			w.WriteHeader(http.StatusNotFound)
			writeJSON(t, w, map[string]any{"message": "job not found"})
		default:
			writeJSON(t, w, body)
		}
	}
}

func (f *forgejoJobs) log(w http.ResponseWriter, r *http.Request) {
	id, _ := strconv.Atoi(r.PathValue("job"))
	f.mu.Lock()
	defer f.mu.Unlock()
	f.logReads++
	_, _ = io.WriteString(w, f.logs[id])
}

// set replaces the job list, and the log of job 1.
func (f *forgejoJobs) set(log string, jobs ...map[string]any) {
	f.mu.Lock()
	defer f.mu.Unlock()
	f.jobs = jobs
	f.logs = map[int]string{1: log}
}

func TestListChecks_CarriesTheAttemptForgejoNames(t *testing.T) {
	t.Parallel()

	f := &forgejoJobs{jobs: []map[string]any{forgejoJob(1, "failure", 3)}}

	checks, err := f.client(t).ListChecks(t.Context(), "alrayyes", "a", 5)

	require.NoError(t, err)
	require.Len(t, checks, 1)
	assert.Equal(t, int64(3), checks[0].JobAttempt)
}

func TestListDefaultBranchChecks_CarriesTheAttemptForgejoNames(t *testing.T) {
	t.Parallel()

	f := &forgejoJobs{jobs: []map[string]any{forgejoJob(1, "success", 2)}}

	checks, err := f.client(t).ListDefaultBranchChecks(t.Context(), "alrayyes", "a")

	require.NoError(t, err)
	require.Len(t, checks, 1)
	assert.Equal(t, int64(2), checks[0].JobAttempt)
}

// Forgejo numbers attempts per job, so after one job is run again its siblings
// are still on the one before. They are all still the run's jobs.
func TestForgejoJobRunAgainOnItsOwnHidesNoSiblingJob(t *testing.T) {
	t.Parallel()

	lists := map[string]func(*testing.T, *forgejo.Client) ([]dashboard.Check, error){
		"pull request": func(t *testing.T, c *forgejo.Client) ([]dashboard.Check, error) {
			t.Helper()

			return c.ListChecks(t.Context(), "alrayyes", "a", 5)
		},
		"default branch": func(t *testing.T, c *forgejo.Client) ([]dashboard.Check, error) {
			t.Helper()

			return c.ListDefaultBranchChecks(t.Context(), "alrayyes", "a")
		},
	}
	for name, list := range lists {
		t.Run(name, func(t *testing.T) {
			t.Parallel()

			f := &forgejoJobs{jobs: []map[string]any{forgejoJob(1, "failure", 1), forgejoJob(2, "success", 2)}}

			checks, err := list(t, f.client(t))

			require.NoError(t, err)
			require.Len(t, checks, 2)
			assert.Len(t, dashboard.NewestRuns(checks), 2, "the failure still counts")
			runs := dashboard.MainBranchRuns(checks)
			require.Len(t, runs, 1)
			assert.Len(t, runs[0].Checks, 2)
		})
	}
}

func TestJobExcerpt_AForgejoJobThatFailedAgainIsReadAgain(t *testing.T) {
	t.Parallel()

	f := &forgejoJobs{}
	client := f.client(t)
	f.set("first attempt\n", forgejoJob(1, "failure", 1))
	first, err := listThenExcerpt(t, client, "a", 1)
	require.NoError(t, err)

	f.set("second attempt\n", forgejoJob(1, "failure", 2))
	second, err := listThenExcerpt(t, client, "a", 1)

	require.NoError(t, err)
	assert.Equal(t, "first attempt", first)
	assert.Equal(t, "second attempt", second)
}

func TestJobExcerpt_AForgejoJobRunningAgainDoesNotServeItsLastAttempt(t *testing.T) {
	t.Parallel()

	f := &forgejoJobs{}
	client := f.client(t)
	f.set("first attempt\n", forgejoJob(1, "failure", 1))
	_, err := listThenExcerpt(t, client, "a", 1)
	require.NoError(t, err)

	f.set("second attempt\n", forgejoJob(1, "running", 2))
	again, err := listThenExcerpt(t, client, "a", 1)

	require.NoError(t, err)
	assert.Equal(t, "second attempt", again)
}

const (
	jobStarted = "2026-10-10T09:01:00Z"
	jobStopped = "2026-10-10T09:03:30Z"
)

// finishedForgejoJobs is n finished jobs the one-job route has times for.
func finishedForgejoJobs(n int, status string) *forgejoJobs {
	f := &forgejoJobs{single: map[int]map[string]any{}}
	for id := 1; id <= n; id++ {
		j := forgejoJob(id, status, 1)
		f.jobs = append(f.jobs, j)
		f.single[id] = withSteps(j, jobStarted, jobStopped)
	}

	return f
}

func (f *forgejoJobs) readsSeen() []int {
	f.mu.Lock()
	defer f.mu.Unlock()

	return slices.Clone(f.reads)
}

func assertJobTimes(t *testing.T, check dashboard.Check, started, stopped string) {
	t.Helper()
	require.NotNil(t, check.StartedAt, check.Name)
	require.NotNil(t, check.CompletedAt, check.Name)
	assert.Equal(t, started, check.StartedAt.UTC().Format(time.RFC3339), check.Name)
	assert.Equal(t, stopped, check.CompletedAt.UTC().Format(time.RFC3339), check.Name)
}

func timed(checks []dashboard.Check) int {
	n := 0
	for _, c := range checks {
		if c.CompletedAt != nil {
			n++
		}
	}

	return n
}

func TestListChecks_AFinishedForgejoJobCarriesItsTimes(t *testing.T) {
	t.Parallel()

	for _, status := range []string{"success", "failure", "cancelled"} {
		t.Run(status, func(t *testing.T) {
			t.Parallel()

			checks, err := finishedForgejoJobs(1, status).client(t).ListChecks(t.Context(), "alrayyes", "a", 5)

			require.NoError(t, err)
			require.Len(t, checks, 1)
			assertJobTimes(t, checks[0], jobStarted, jobStopped)
		})
	}
}

func TestListDefaultBranchChecks_AFinishedForgejoJobCarriesItsTimes(t *testing.T) {
	t.Parallel()

	checks, err := finishedForgejoJobs(1, "success").client(t).ListDefaultBranchChecks(t.Context(), "alrayyes", "a")

	require.NoError(t, err)
	require.Len(t, checks, 1)
	assertJobTimes(t, checks[0], jobStarted, jobStopped)
}

func TestListChecks_AForgejoJobsTimesAreReadOncePerAttempt(t *testing.T) {
	t.Parallel()

	f := finishedForgejoJobs(1, "success")
	client := f.client(t)
	list := func() dashboard.Check {
		checks, err := client.ListChecks(t.Context(), "alrayyes", "a", 5)
		require.NoError(t, err)
		require.Len(t, checks, 1)

		return checks[0]
	}
	list()
	assertJobTimes(t, list(), jobStarted, jobStopped)
	assert.Len(t, f.readsSeen(), 1, "a finished attempt never changes")

	again := forgejoJob(1, "success", 2)
	f.mu.Lock()
	f.jobs = []map[string]any{again}
	f.single[1] = withSteps(again, "2026-10-11T10:00:00Z", "2026-10-11T10:00:09Z")
	f.mu.Unlock()

	assertJobTimes(t, list(), "2026-10-11T10:00:00Z", "2026-10-11T10:00:09Z")
	assert.Len(t, f.readsSeen(), 2)
}

func TestListChecks_AForgejoJobThatHasNotFinishedOrNeverRanCostsNoRead(t *testing.T) {
	t.Parallel()

	f := &forgejoJobs{jobs: []map[string]any{
		forgejoJob(1, "running", 1), forgejoJob(2, "waiting", 2), forgejoJob(3, "skipped", 0), forgejoJob(4, "cancelled", 0),
		withoutTask(forgejoJob(5, "cancelled", 1)),
	}}

	checks, err := f.client(t).ListChecks(t.Context(), "alrayyes", "a", 5)

	require.NoError(t, err)
	require.Len(t, checks, 5)
	assert.Zero(t, timed(checks))
	assert.Empty(t, f.readsSeen())
}

// withoutTask is job as Forgejo lists one no runner ever picked up.
func withoutTask(job map[string]any) map[string]any {
	out := maps.Clone(job)
	out["task_id"] = 0

	return out
}

// Forgejo leaves the jobs that needed a failed one blocked for good. The page
// shows them cancelled, but they never ran, so they have no times to read.
func TestListDefaultBranchChecks_ABlockedForgejoJobCostsNoTimeRead(t *testing.T) {
	t.Parallel()

	f := finishedForgejoJobs(22, "success")
	f.jobs[0] = forgejoJob(1, "failure", 1)
	f.single[1] = withSteps(f.jobs[0], jobStarted, jobStopped)
	for id := 2; id <= 21; id++ {
		f.jobs[id-1] = forgejoJob(id, "blocked", 1)
		f.single[id] = f.jobs[id-1]
	}
	client := f.client(t)

	var checks []dashboard.Check
	for range 3 {
		var err error
		checks, err = client.ListDefaultBranchChecks(t.Context(), "alrayyes", "a")
		require.NoError(t, err)
	}

	assert.Equal(t, []int{1, 22}, f.readsSeen())
	assert.Equal(t, 2, timed(checks))
}

func TestListChecks_AForgejoJobsTimesAreLeftOffWhenTheOneJobRouteAnswersSomethingElse(t *testing.T) {
	t.Parallel()

	listed := forgejoJob(1, "success", 1)
	for name, single := range map[string]map[string]any{
		"run again since the listing": withSteps(forgejoJob(1, "success", 2), jobStarted, jobStopped),
		"no stop time yet":            withSteps(listed, jobStarted, ""),
		"running again":               withSteps(forgejoJob(1, "running", 1), jobStarted, jobStopped),
	} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()

			f := &forgejoJobs{jobs: []map[string]any{listed}, single: map[int]map[string]any{1: single}}
			client := f.client(t)

			checks, err := client.ListChecks(t.Context(), "alrayyes", "a", 5)
			require.NoError(t, err)
			_, err = client.ListChecks(t.Context(), "alrayyes", "a", 5)
			require.NoError(t, err)

			require.Len(t, checks, 1)
			assert.Nil(t, checks[0].CompletedAt)
			assert.Len(t, f.readsSeen(), 2, "nothing is kept, so it is asked for again")
		})
	}
}

func TestListChecks_AForgejoJobThatFinishedWithNoStepsIsAskedOnce(t *testing.T) {
	t.Parallel()

	// A finished job the one-job route answers without steps has no times, and
	// a finished attempt gains none.
	listed := forgejoJob(1, "cancelled", 2)
	f := &forgejoJobs{jobs: []map[string]any{listed}, single: map[int]map[string]any{1: listed}}
	client := f.client(t)

	for range 2 {
		checks, err := client.ListChecks(t.Context(), "alrayyes", "a", 5)
		require.NoError(t, err)
		require.Len(t, checks, 1)
		assert.Nil(t, checks[0].CompletedAt)
	}
	assert.Len(t, f.readsSeen(), 1)
}

func TestListChecks_ReadsTheTimesOfAtMostTwentyForgejoJobsAListing(t *testing.T) {
	t.Parallel()

	f := finishedForgejoJobs(25, "success")
	client := f.client(t)
	list := func() []dashboard.Check {
		checks, err := client.ListChecks(t.Context(), "alrayyes", "a", 5)
		require.NoError(t, err)

		return checks
	}

	assert.Equal(t, 20, timed(list()))
	assert.Len(t, f.readsSeen(), 20)
	assert.Equal(t, 25, timed(list()), "what was read is kept, so the next listing reads the rest")
	assert.Len(t, f.readsSeen(), 25)
}

func TestListChecks_ReadsAFailedForgejoJobsTimesFirst(t *testing.T) {
	t.Parallel()

	f := finishedForgejoJobs(25, "success")
	f.jobs[24]["status"] = "failure"
	f.single[25] = withSteps(f.jobs[24], jobStarted, jobStopped)

	_, err := f.client(t).ListChecks(t.Context(), "alrayyes", "a", 5)

	require.NoError(t, err)
	require.NotEmpty(t, f.readsSeen())
	assert.Equal(t, 25, f.readsSeen()[0])
}

// A forge that refuses the token or limits the rate would answer every other
// job the same way.
func TestListChecks_ARefusedJobTimeReadStillListsTheChecksAndAsksNoMore(t *testing.T) {
	t.Parallel()

	for _, status := range []int{http.StatusUnauthorized, http.StatusForbidden, http.StatusTooManyRequests} {
		t.Run(strconv.Itoa(status), func(t *testing.T) {
			t.Parallel()

			f := finishedForgejoJobs(3, "success")
			f.singleStatus = status

			checks, err := f.client(t).ListChecks(t.Context(), "alrayyes", "a", 5)

			require.NoError(t, err)
			require.Len(t, checks, 3)
			assert.Zero(t, timed(checks))
			assert.Len(t, f.readsSeen(), 1)
		})
	}
}

func TestListChecks_AForgejoJobThatCannotBeReadStarvesNoOtherJob(t *testing.T) {
	t.Parallel()

	for _, status := range []int{http.StatusNotFound, http.StatusInternalServerError} {
		t.Run(strconv.Itoa(status), func(t *testing.T) {
			t.Parallel()

			f := finishedForgejoJobs(3, "failure")
			f.broken = map[int]int{1: status}
			client := f.client(t)
			now := time.Now()
			forgejo.SetJobTimeClock(client, func() time.Time { return now })
			list := func() []dashboard.Check {
				checks, err := client.ListChecks(t.Context(), "alrayyes", "a", 5)
				require.NoError(t, err)

				return checks
			}

			assert.Equal(t, 2, timed(list()), "the jobs after it are still read")
			list()
			assert.Equal(t, []int{1, 2, 3}, f.readsSeen(), "and it is left alone for a while")

			now = now.Add(2 * time.Minute)
			list()
			assert.Equal(t, []int{1, 2, 3, 1}, f.readsSeen())
		})
	}
}

// Running out of our own time says nothing about the forge, so it is not
// recorded as a request that failed.
func TestListChecks_RunningOutOfTimeForJobTimesIsNoForgeFailure(t *testing.T) {
	t.Parallel()

	f := finishedForgejoJobs(2, "failure")
	f.hang = map[int]bool{1: true}
	recorder := &fakeRecorder{}
	client := f.client(t, recorder)
	forgejo.SetJobTimeBudget(client, 200*time.Millisecond)

	checks, err := client.ListChecks(t.Context(), "alrayyes", "a", 5)

	require.NoError(t, err)
	require.Len(t, checks, 2)
	require.Equal(t, []int{1}, f.readsSeen())
	for _, e := range recorder.all() {
		if strings.HasSuffix(e.Endpoint, "/actions/jobs/1") {
			assert.Fail(t, "the abandoned read was recorded", "outcome %q", e.Outcome)
		}
	}

	forgejo.SetJobTimeBudget(client, 5*time.Second)
	checks, err = client.ListChecks(t.Context(), "alrayyes", "a", 5)

	require.NoError(t, err)
	assert.Equal(t, 1, timed(checks), "the job that hung doesn't take the next list's time too")
	assert.Equal(t, []int{1, 2}, f.readsSeen())
}

func TestJobExcerpt_AForgejoJobThatFinishedLongAgoIsReadOnce(t *testing.T) {
	t.Parallel()

	f := finishedForgejoJobs(1, "failure")
	f.logs = map[int]string{1: "boom\n"}
	client := f.client(t)
	_, err := listThenExcerpt(t, client, "a", 1)
	require.NoError(t, err)
	forgejo.SetExcerptClockForTest(client, func() time.Time { return time.Now().Add(time.Hour) })

	text, err := listThenExcerpt(t, client, "a", 1)

	require.NoError(t, err)
	assert.Equal(t, "boom", text)
	f.mu.Lock()
	defer f.mu.Unlock()
	assert.Equal(t, 1, f.logReads, "a settled log never changes")
}

// A Forgejo before 17 has no one-job route, so every read answers 404. Once one
// has, a listing reads one job to see whether that still holds.
func TestListChecks_AForgejoWithoutTheOneJobRouteIsAskedOneJobAListing(t *testing.T) {
	t.Parallel()

	f := finishedForgejoJobs(50, "success")
	f.singleStatus = http.StatusNotFound
	client := f.client(t)
	list := func() []dashboard.Check {
		checks, err := client.ListChecks(t.Context(), "alrayyes", "a", 5)
		require.NoError(t, err)

		return checks
	}

	checks := list()
	assert.Len(t, checks, 50, "the rows still show")
	assert.Zero(t, timed(checks))
	first := len(f.readsSeen())
	assert.LessOrEqual(t, first, 2, "the first 404 teaches the route is missing")

	require.Len(t, list(), 50)
	assert.Len(t, f.readsSeen(), first+1, "each later listing asks one job")
	require.Len(t, list(), 50)
	assert.Len(t, f.readsSeen(), first+2)
}

func TestListChecks_AForgejoThatGainsTheOneJobRouteIsReadAgain(t *testing.T) {
	t.Parallel()

	f := finishedForgejoJobs(5, "success")
	f.singleStatus = http.StatusNotFound
	old := f.client(t)
	_, err := old.ListChecks(t.Context(), "alrayyes", "a", 5)
	require.NoError(t, err)

	f.mu.Lock()
	f.singleStatus = 0
	f.mu.Unlock()
	restarted := f.client(t)
	checks, err := restarted.ListChecks(t.Context(), "alrayyes", "a", 5)
	require.NoError(t, err)

	assert.Equal(t, 5, timed(checks))
}

func TestListChecks_ARouteThatAnswersAgainIsReadForEveryJob(t *testing.T) {
	t.Parallel()

	f := finishedForgejoJobs(6, "success")
	f.singleStatus = http.StatusNotFound
	client := f.client(t)
	now := time.Now()
	forgejo.SetJobTimeClock(client, func() time.Time { return now })
	_, err := client.ListChecks(t.Context(), "alrayyes", "a", 5)
	require.NoError(t, err)

	f.mu.Lock()
	f.singleStatus = 0
	f.mu.Unlock()
	now = now.Add(2 * time.Minute)
	checks, err := client.ListChecks(t.Context(), "alrayyes", "a", 5)
	require.NoError(t, err)

	assert.Equal(t, 6, timed(checks), "one answer shows the route is there, so the rest are read")
}

// Only a 404 says the one-job route may be missing. Another failure says
// nothing of the route, so it must not make lists probe.
func TestListChecks_OnlyA404MakesListsAskOneJobAtATime(t *testing.T) {
	t.Parallel()

	for _, status := range []int{http.StatusForbidden, http.StatusInternalServerError} {
		t.Run(strconv.Itoa(status), func(t *testing.T) {
			t.Parallel()

			f := finishedForgejoJobs(6, "success")
			f.singleStatus = status
			client := f.client(t)

			checks, err := client.ListChecks(t.Context(), "alrayyes", "a", 5)
			require.NoError(t, err)

			assert.Len(t, checks, 6)
			if status == http.StatusInternalServerError {
				assert.Len(t, f.readsSeen(), 6, "every job is still read")
			} else {
				assert.NotEmpty(t, f.readsSeen())
			}
			f.mu.Lock()
			f.singleStatus = 0
			f.mu.Unlock()
			now := time.Now()
			forgejo.SetJobTimeClock(client, func() time.Time { return now.Add(2 * time.Minute) })
			checks, err = client.ListChecks(t.Context(), "alrayyes", "a", 5)
			require.NoError(t, err)
			assert.Equal(t, 6, timed(checks), "the route was never thought missing")
		})
	}
}
