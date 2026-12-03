package forgejo_test

import (
	"testing"
)

// Forgejo grades a run that still has a running or waiting job as running or
// waiting, whatever its failed jobs say, so a rerun has to look inside such a
// run for a failed job.

// runWithStatus is a forge with one ci.yaml run on a pull request, graded
// status, holding jobs.
func runWithStatus(status string, jobs ...map[string]any) *rerunServer {
	s := cancelledRuns(nil, jobs)
	s.runs[0]["status"] = status

	return s
}

func TestRerunFailedChecks_RestartsTheFailedJobOfARunStillGoing(t *testing.T) {
	t.Parallel()

	for _, status := range []string{"running", "waiting", "blocked"} {
		t.Run(status, func(t *testing.T) {
			t.Parallel()

			assertRerunsOnPullRequest(t, runWithStatus(status,
				namedJob(1, "lint", "failure"), namedJob(2, "e2e", "running"), namedJob(3, "docs", "success"),
			), "1")
		})
	}
}

func TestRerunFailedChecks_ARunStillGoingWithNoFailedJobAddsNothing(t *testing.T) {
	t.Parallel()
	s := cancelledRuns(nil,
		[]map[string]any{namedJob(1, "lint", "success"), namedJob(2, "e2e", "running")},
		[]map[string]any{namedJob(3, "lint", "failure"), namedJob(4, "e2e", "waiting")},
	)
	s.runs[0]["status"] = "running"
	s.runs[1]["status"] = "waiting"
	s.runs[0]["workflow_id"] = "nightly.yaml"

	assertRerunsOnPullRequest(t, s, "3")
}

func TestRerunFailedChecks_ARunStillGoingWithNoFailedJob_IsNothingToRerun(t *testing.T) {
	t.Parallel()

	assertNothingToRerunOnPullRequest(t, runWithStatus("running",
		namedJob(1, "lint", "success"), namedJob(2, "e2e", "running"),
	))
}

func TestRerunFailedChecks_AFailedJobOfARunStillGoingThatPassedInANewerRunStaysPassed(t *testing.T) {
	t.Parallel()
	s := cancelledRuns(
		[]map[string]string{jobStatus("success", "ci / lint (pull_request)", 2, 0)},
		[]map[string]any{namedJob(1, "lint", "failure"), namedJob(2, "e2e", "running")},
		[]map[string]any{namedJob(3, "lint", "success")},
	)
	s.runs[0]["status"] = "running"
	s.runs[1]["status"] = "success"

	assertNothingToRerunOnPullRequest(t, s)
}

// The newer run is partly cancelled, so it replaces no run, but its passing
// lint takes over the older run's failed one.
func TestRerunFailedChecks_AFailedJobOfARunStillGoingThatPassedInAPartlyCancelledRunStaysPassed(t *testing.T) {
	t.Parallel()
	s := cancelledRuns(
		[]map[string]string{jobStatus("success", "ci / lint (pull_request)", 2, 0)},
		[]map[string]any{namedJob(1, "lint", "failure"), namedJob(2, "e2e", "running")},
		[]map[string]any{namedJob(3, "lint", "success"), namedJob(4, "e2e", "cancelled")},
	)
	s.runs[0]["status"] = "running"

	assertNothingToRerunOnPullRequest(t, s)
}

// A cancelled job's status is a failure one too, so the check a rerun is asked
// about has to read a replaced run's jobs and agree with the rerun.
func TestRerunFailedChecks_AReplacedRunStillGoingPointedAtByACancelledJob_IsNothingToRerun(t *testing.T) {
	t.Parallel()
	s := cancelledRuns(
		[]map[string]string{
			jobStatus("success", "ci / lint (pull_request)", 2, 0),
			jobStatus("failure", "ci / e2e (pull_request)", 1, 1),
		},
		[]map[string]any{namedJob(1, "lint", "running"), namedJob(2, "e2e", "cancelled")},
		[]map[string]any{namedJob(3, "lint", "success")},
	)
	s.runs[0]["status"] = "running"
	s.runs[1]["status"] = "success"

	assertNothingToRerunOnPullRequest(t, s)
}

func TestRerunFailedChecks_RestartsTheFailedJobAStatusStillPointsAtInAReplacedRunStillGoing(t *testing.T) {
	t.Parallel()

	for _, status := range []string{"running", "waiting", "blocked"} {
		t.Run(status, func(t *testing.T) {
			t.Parallel()
			s := cancelledRuns(
				[]map[string]string{
					jobStatus("success", "ci / lint (pull_request)", 2, 0),
					jobStatus("failure", "ci / e2e (pull_request)", 1, 1),
				},
				[]map[string]any{namedJob(1, "lint", "running"), namedJob(2, "e2e", "failure")},
				[]map[string]any{namedJob(3, "lint", "success")},
			)
			s.runs[0]["status"] = status
			s.runs[1]["status"] = "success"

			assertRerunsOnPullRequest(t, s, "2")
		})
	}
}
