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
