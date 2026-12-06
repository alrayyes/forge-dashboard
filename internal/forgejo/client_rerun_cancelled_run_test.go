package forgejo_test

import (
	"testing"

	"github.com/alrayyes/forge-dashboard/internal/dashboard"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

// Forgejo grades a run with both a cancelled and a failed job as cancelled, so
// a rerun has to look inside cancelled runs for failed jobs (#5297).

// cancelledRuns is a forge with one cancelled run for each job list, numbered
// from 1 in order, so run n has id 10+n. All are ci.yaml on pull_request.
func cancelledRuns(statuses []map[string]string, jobs ...[]map[string]any) *rerunServer {
	s := &rerunServer{statuses: statuses}
	s.jobs = map[int][]map[string]any{}
	for i, list := range jobs {
		number := i + 1
		s.runs = append(s.runs, map[string]any{
			"id": 10 + number, "index_in_repo": number, "status": "cancelled",
			"workflow_id": "ci.yaml", "event": "pull_request",
		})
		s.jobs[10+number] = list
	}

	return s
}

func lintFailedE2ECancelled() []map[string]any {
	return []map[string]any{namedJob(1, "lint", "failure"), namedJob(2, "e2e", "cancelled")}
}

func assertRerunsOnPullRequest(t *testing.T, s *rerunServer, want ...string) {
	t.Helper()
	client := s.start(t)

	require.NoError(t, client.CanRerunFailedChecks(t.Context(), "alrayyes", "a", 5))
	require.NoError(t, client.RerunFailedChecks(t.Context(), "alrayyes", "a", 5))

	assert.Equal(t, want, s.rerunsSeen())
}

func assertNothingToRerunOnPullRequest(t *testing.T, s *rerunServer) {
	t.Helper()
	client := s.start(t)

	probe := client.CanRerunFailedChecks(t.Context(), "alrayyes", "a", 5)
	err := client.RerunFailedChecks(t.Context(), "alrayyes", "a", 5)

	assert.Equal(t, "no failed job to rerun on this pull request", dashboard.ForgeMessage(probe))
	assert.Equal(t, "no failed job to rerun on this pull request", dashboard.ForgeMessage(err))
	assert.Empty(t, s.rerunsSeen())
}

func TestRerunFailedChecks_RestartsTheFailedJobOfACancelledRun(t *testing.T) {
	t.Parallel()

	// No status route: with one run there is nothing to compare it with.
	assertRerunsOnPullRequest(t, cancelledRuns(nil, lintFailedE2ECancelled()), "1")
}

func TestRerunFailedChecks_ACancelledRunWithNoFailedJobAddsNothing(t *testing.T) {
	t.Parallel()
	s := cancelledRuns(nil,
		[]map[string]any{namedJob(1, "lint", "success"), namedJob(2, "e2e", "cancelled")},
		[]map[string]any{namedJob(3, "lint", "failure"), namedJob(4, "e2e", "cancelled")},
	)
	s.runs[0]["workflow_id"] = "nightly.yaml"

	assertRerunsOnPullRequest(t, s, "3")
}

func TestRerunFailedChecks_OnlyCancelledJobs_IsNothingToRerun(t *testing.T) {
	t.Parallel()

	assertNothingToRerunOnPullRequest(t, cancelledRuns(nil,
		[]map[string]any{namedJob(1, "lint", "success"), namedJob(2, "e2e", "cancelled")},
	))
}

func TestRerunFailedChecks_AJobOfACancelledRunThatPassedSinceStaysPassed(t *testing.T) {
	t.Parallel()

	older := []map[string]any{
		namedJob(1, "lint", "failure"), namedJob(2, "docs", "failure"), namedJob(3, "e2e", "cancelled"),
	}
	lintPassed := jobStatus("success", "ci / lint (pull_request)", 2, 0)
	docsFailed := jobStatus("failure", "ci / docs (pull_request)", 1, 1)

	tests := []struct {
		name   string
		status string
	}{
		{name: "in a run that passed", status: "success"},
		{name: "in a partly cancelled run", status: "cancelled"},
	}

	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			t.Parallel()
			s := cancelledRuns(
				[]map[string]string{lintPassed, docsFailed},
				older,
				[]map[string]any{namedJob(4, "lint", "success")},
			)
			s.runs[1]["status"] = tt.status
			// The forge reads a job again after a rerun, so each case has its own.
			s.jobs[11] = []map[string]any{
				namedJob(1, "lint", "failure"), namedJob(2, "docs", "failure"), namedJob(3, "e2e", "cancelled"),
			}

			assertRerunsOnPullRequest(t, s, "2")
		})
	}
}

// Run 1 fails lint, run 2 passes it, run 3 fails it again. Both newer runs
// were partly cancelled.
func TestRerunFailedChecks_AJobFailingAgainInALaterCancelledRunIsRestartedThere(t *testing.T) {
	t.Parallel()
	s := cancelledRuns(
		[]map[string]string{jobStatus("failure", "ci / lint (pull_request)", 3, 0)},
		[]map[string]any{namedJob(1, "lint", "failure")},
		[]map[string]any{namedJob(2, "lint", "success"), namedJob(3, "e2e", "cancelled")},
		[]map[string]any{namedJob(4, "lint", "failure"), namedJob(5, "e2e", "cancelled")},
	)
	s.runs[0]["status"] = "failure"

	assertRerunsOnPullRequest(t, s, "4")
}

// A cancelled job's status is a failure one too, so a replaced run a status
// points at need not hold a failed job.
func TestRerunFailedChecks_AReplacedCancelledRun(t *testing.T) {
	t.Parallel()

	newer := []map[string]any{namedJob(3, "lint", "success")}
	lintPassed := jobStatus("success", "ci / lint (pull_request)", 2, 0)

	t.Run("a failed job a status still points at is restarted", func(t *testing.T) {
		t.Parallel()
		s := cancelledRuns(
			[]map[string]string{lintPassed, jobStatus("failure", "ci / docs (pull_request)", 1, 0)},
			[]map[string]any{namedJob(1, "docs", "failure"), namedJob(2, "e2e", "cancelled")},
			newer,
		)
		s.runs[1]["status"] = "success"

		assertRerunsOnPullRequest(t, s, "1")
	})

	t.Run("a status pointing at its cancelled job restarts nothing", func(t *testing.T) {
		t.Parallel()
		s := cancelledRuns(
			[]map[string]string{lintPassed, jobStatus("failure", "ci / e2e (pull_request)", 1, 1)},
			[]map[string]any{namedJob(1, "lint", "failure"), namedJob(2, "e2e", "cancelled")},
			newer,
		)
		s.runs[1]["status"] = "success"

		assertNothingToRerunOnPullRequest(t, s)
	})
}

// A replaced run no failure status points at adds nothing whatever its jobs
// say, so they aren't read, and a list that would fail stops nothing.
func TestRerunFailedChecks_AReplacedCancelledRunNothingPointsAtIsNotRead(t *testing.T) {
	t.Parallel()

	tests := []struct {
		name     string
		statuses []map[string]string
	}{
		{name: "no status points at it", statuses: []map[string]string{
			jobStatus("failure", "ci / lint (pull_request)", 2, 0),
		}},
		{name: "only a passing status points at it", statuses: []map[string]string{
			jobStatus("success", "ci / docs (pull_request)", 1, 0),
			jobStatus("failure", "ci / lint (pull_request)", 2, 0),
		}},
	}

	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			t.Parallel()
			s := cancelledRuns(tt.statuses,
				lintFailedE2ECancelled(),
				[]map[string]any{namedJob(3, "lint", "failure")},
			)
			s.runs[1]["status"] = "failure"
			s.listFail = map[int]int{11: 500}

			assertRerunsOnPullRequest(t, s, "3")
		})
	}
}

// Statuses read in part replace nothing, so a cancelled run with a newer one
// still has to show a failed job to count.
func TestRerunFailedChecks_StatusesReadInPart_ACancelledRunWithNoFailedJobAddsNothing(t *testing.T) {
	t.Parallel()
	s := cancelledRuns(
		[]map[string]string{
			jobStatus("success", "ci / lint (pull_request)", 2, 0),
			jobStatus("success", "ci / docs (pull_request)", 2, 1),
		},
		[]map[string]any{namedJob(1, "lint", "success"), namedJob(2, "e2e", "cancelled")},
		[]map[string]any{namedJob(3, "lint", "success")},
	)
	s.runs[1]["status"] = "success"
	s.partialStatus = true

	assertNothingToRerunOnPullRequest(t, s)
}

// A cancelled run whose jobs can't be read may hold a failed one.
func TestRerunFailedChecks_ACancelledRunsJobsCannotBeRead_IsAnError(t *testing.T) {
	t.Parallel()
	s := cancelledRuns(nil, lintFailedE2ECancelled())
	s.listFail = map[int]int{11: 500}

	err := s.start(t).RerunFailedChecks(t.Context(), "alrayyes", "a", 5)

	require.Error(t, err)
	assert.NotEqual(t, "no failed job to rerun on this pull request", dashboard.ForgeMessage(err))
	assert.Empty(t, s.rerunsSeen())
}

// The lookup reads each run's jobs once, however many runs compare with it.
// The rerun then reads the run it works on afresh.
func TestRerunFailedChecks_ReadsEachRunsJobsOnceToFindTheFailures(t *testing.T) {
	t.Parallel()
	s := cancelledRuns(
		[]map[string]string{jobStatus("failure", "ci / lint (pull_request)", 2, 0)},
		[]map[string]any{namedJob(1, "docs", "failure"), namedJob(2, "e2e", "cancelled")},
		[]map[string]any{namedJob(3, "lint", "failure"), namedJob(4, "e2e", "cancelled")},
	)
	client := s.start(t)

	require.NoError(t, client.CanRerunFailedChecks(t.Context(), "alrayyes", "a", 5))

	assert.Equal(t, 2, s.listingsSeen())
}

// An older cancelled run a newer one replaced, with no failed job, can't
// contribute whatever the statuses say, so statuses that can't be read don't
// stop the newer run's failed job from going again. The fake has no status
// route, so every read of them fails.
func TestRerunFailedChecks_StatusesCannotBeRead(t *testing.T) {
	t.Parallel()

	t.Run("a replaced run with no failed job doesn't need them", func(t *testing.T) {
		t.Parallel()
		s := cancelledRuns(nil,
			[]map[string]any{namedJob(1, "lint", "success"), namedJob(2, "e2e", "cancelled")},
			[]map[string]any{namedJob(3, "lint", "failure")},
		)
		s.runs[1]["status"] = "failure"

		assertRerunsOnPullRequest(t, s, "3")
	})

	t.Run("a replaced run with a failed job does, and nothing restarts", func(t *testing.T) {
		t.Parallel()
		s := cancelledRuns(nil,
			lintFailedE2ECancelled(),
			[]map[string]any{namedJob(3, "lint", "failure")},
		)
		s.runs[1]["status"] = "failure"

		err := s.start(t).RerunFailedChecks(t.Context(), "alrayyes", "a", 5)

		require.Error(t, err)
		assert.NotEqual(t, "no failed job to rerun on this pull request", dashboard.ForgeMessage(err))
		assert.Empty(t, s.rerunsSeen())
	})
}

// With the statuses readable the replaced run's jobs aren't listed for them.
func TestRerunFailedChecks_StatusesRead_ReplacedRunNothingPointsAtIsNotListed(t *testing.T) {
	t.Parallel()
	s := cancelledRuns(
		[]map[string]string{jobStatus("failure", "ci / lint (pull_request)", 2, 0)},
		[]map[string]any{namedJob(1, "lint", "success"), namedJob(2, "e2e", "cancelled")},
		[]map[string]any{namedJob(3, "lint", "failure")},
	)
	s.runs[1]["status"] = "failure"

	require.NoError(t, s.start(t).CanRerunFailedChecks(t.Context(), "alrayyes", "a", 5))

	assert.Equal(t, 0, s.listingsSeen(), "no job list is read when the statuses can be")
}
