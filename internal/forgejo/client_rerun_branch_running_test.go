package forgejo_test

import (
	"testing"

	"github.com/alrayyes/forge-dashboard/internal/dashboard"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

// Forgejo grades a run that still has a running or waiting job as running or
// waiting, whatever its failed jobs say, so a default branch rerun has to look
// inside such a run for a failed job.

func TestRerunFailedDefaultBranchChecks_RestartsTheFailedJobOfARunStillGoing(t *testing.T) {
	t.Parallel()

	for _, status := range []string{"running", "waiting", "blocked"} {
		t.Run(status, func(t *testing.T) {
			t.Parallel()
			s := &branchRerunServer{runs: []map[string]any{workflowRun(1, 1, "ci.yaml", status)}}
			client := s.startWithJobs(t, map[int][]map[string]any{
				1: {job(101, "failure"), job(102, status), job(103, "success")},
			})

			require.NoError(t, rerunBranch(t, client))

			assert.Equal(t, []string{"101"}, s.rerunsSeen())
		})
	}
}

func TestRerunFailedDefaultBranchChecks_ARunStillGoingWithNoFailedJobAddsNothing(t *testing.T) {
	t.Parallel()
	s := &branchRerunServer{runs: []map[string]any{
		workflowRun(1, 1, "ci.yaml", "running"),
		workflowRun(2, 2, "e2e.yaml", "waiting"),
		workflowRun(3, 3, "lint.yaml", "running"),
	}}
	client := s.startWithJobs(t, map[int][]map[string]any{
		1: {job(101, "success"), job(102, "running")},
		2: {job(103, "success"), job(104, "waiting")},
		3: {job(105, "failure"), job(106, "running")},
	})

	require.NoError(t, rerunBranch(t, client))

	assert.Equal(t, []string{"105"}, s.rerunsSeen())
}

func TestRerunFailedDefaultBranchChecks_ARunStillGoingWithNoFailedJob_IsNothingToRerun(t *testing.T) {
	t.Parallel()

	for _, status := range []string{"running", "waiting"} {
		t.Run(status, func(t *testing.T) {
			t.Parallel()
			s := &branchRerunServer{runs: []map[string]any{workflowRun(1, 1, "ci.yaml", status)}}
			client := s.startWithJobs(t, map[int][]map[string]any{
				1: {job(101, "success"), job(102, status)},
			})

			assertNothingToRerunOnBranch(t, rerunBranch(t, client))

			assert.Empty(t, s.rerunsSeen())
		})
	}
}

// The older run is still going too, but the row goes by the newer one.
func TestRerunFailedDefaultBranchChecks_LeavesAReplacedRunStillGoingAlone(t *testing.T) {
	t.Parallel()
	s := &branchRerunServer{runs: []map[string]any{
		workflowRun(1, 1, "ci.yaml", "running"),
		workflowRun(2, 2, "ci.yaml", "running"),
	}}
	client := s.startWithJobs(t, map[int][]map[string]any{
		1: {job(101, "failure"), job(102, "running")},
		2: {job(103, "failure"), job(104, "running")},
	})

	require.NoError(t, rerunBranch(t, client))

	assert.Equal(t, []string{"103"}, s.rerunsSeen())
}

// The server's row reads running while the run holding the only failed job is
// unfinished. It carries that job, which the page folds into a failed pill with
// a rerun button, so the rerun has to take it.
func TestRerunFailedDefaultBranchChecks_TakesTheFailedJobARunningRowCarries(t *testing.T) {
	t.Parallel()
	s := &branchRerunServer{runs: []map[string]any{workflowRun(1, 1, "ci.yaml", "running")}}
	client := s.startWithJobs(t, map[int][]map[string]any{
		1: {job(101, "failure"), job(102, "running")},
	})

	row, err := client.ReadMainBranch(t.Context(), repoA)
	require.NoError(t, err)
	require.Equal(t, dashboard.MainBranchRunning, row.Status)
	require.Equal(t, dashboard.CheckCounts{Failed: 1, Running: 1}, row.Checks)

	require.NoError(t, rerunBranch(t, client))

	assert.Equal(t, []string{"101"}, s.rerunsSeen())
}

// A run still going is graded and searched for a failure from one listing. The
// rerun then reads it afresh.
func TestRerunFailedDefaultBranchChecks_ListsARunStillGoingOnceToFindItsFailures(t *testing.T) {
	t.Parallel()
	s := &branchRerunServer{runs: []map[string]any{workflowRun(1, 1, "ci.yaml", "running")}}
	client := s.startWithJobs(t, map[int][]map[string]any{
		1: {job(101, "failure"), job(102, "running")},
	})

	require.NoError(t, rerunBranch(t, client))

	assert.Equal(t, 2, s.listingsSeen())
}

// A run whose jobs can't be read may hold a failed one, so nothing is restarted
// on a guess, not even the failed run beside it.
func TestRerunFailedDefaultBranchChecks_ARunningRunsJobsCannotBeRead_IsAnError(t *testing.T) {
	t.Parallel()
	s := &branchRerunServer{runs: []map[string]any{
		workflowRun(1, 1, "ci.yaml", "running"),
		workflowRun(2, 2, "lint.yaml", "failure"),
	}}
	s.listFail = map[int]int{1: 500}

	err := rerunBranch(t, s.start(t))

	require.Error(t, err)
	assert.NotEqual(t, "no failed job to rerun on this branch", dashboard.ForgeMessage(err))
	assert.Empty(t, s.rerunsSeen())
}
