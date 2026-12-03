package forgejo_test

import (
	"maps"
	"testing"

	"github.com/alrayyes/forge-dashboard/internal/dashboard"
	"github.com/alrayyes/forge-dashboard/internal/forgejo"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

// workflowRun is a run of workflow on the default branch's head commit, number
// in the repo.
func workflowRun(id, number int, workflow, status string) map[string]any {
	run := branchRun(id, "new", "main", status)
	run["workflow_id"] = workflow
	run["index_in_repo"] = number

	return run
}

// startWithJobs is start with the jobs of some runs replaced.
func (s *branchRerunServer) startWithJobs(t *testing.T, jobs map[int][]map[string]any) *forgejo.Client {
	t.Helper()
	client := s.start(t)
	s.fakeJobs.mu.Lock()
	defer s.fakeJobs.mu.Unlock()
	maps.Copy(s.jobs, jobs)

	return client
}

func rerunBranch(t *testing.T, client *forgejo.Client) error {
	t.Helper()

	return client.RerunFailedDefaultBranchChecks(t.Context(), "alrayyes", "a", "main") //nolint:wrapcheck // the test reads the client's own error
}

func assertNothingToRerunOnBranch(t *testing.T, err error) {
	t.Helper()
	require.Error(t, err)
	assert.Equal(t, "no failed job to rerun on this branch", dashboard.ForgeMessage(err))
}

func TestRerunFailedDefaultBranchChecks_LeavesAReplacedRunAlone(t *testing.T) {
	t.Parallel()
	s := &branchRerunServer{runs: []map[string]any{
		workflowRun(1, 1, "ci.yaml", "failure"),
		workflowRun(2, 2, "ci.yaml", "success"),
	}}
	client := s.start(t)

	err := rerunBranch(t, client)

	assertNothingToRerunOnBranch(t, err)
	assert.Empty(t, s.rerunsSeen())
	assert.Zero(t, s.listingsSeen(), "a finished run's jobs say nothing about which runs are replaced")

	// What the dialog lists is what a rerun works from: no failure, no rerun.
	checks, err := client.ListDefaultBranchChecks(t.Context(), "alrayyes", "a")
	require.NoError(t, err)
	require.NotEmpty(t, checks)
	for _, c := range checks {
		assert.NotEqual(t, dashboard.CheckFailure, c.State, c.Name)
	}
}

func TestRerunFailedDefaultBranchChecks_ACancelledNewerRunReplacesNothing(t *testing.T) {
	t.Parallel()
	s := &branchRerunServer{runs: []map[string]any{
		workflowRun(1, 1, "ci.yaml", "failure"),
		workflowRun(2, 2, "ci.yaml", "cancelled"),
	}}

	require.NoError(t, rerunBranch(t, s.start(t)))

	assert.Equal(t, []string{"101"}, s.rerunsSeen())
}

func TestRerunFailedDefaultBranchChecks_RerunsTheFailedRunsOfEveryWorkflow(t *testing.T) {
	t.Parallel()
	s := &branchRerunServer{runs: []map[string]any{
		workflowRun(1, 1, "ci.yaml", "failure"),
		workflowRun(2, 2, "lint.yaml", "failure"),
	}}

	require.NoError(t, rerunBranch(t, s.start(t)))

	assert.ElementsMatch(t, []string{"101", "102"}, s.rerunsSeen())
}

// The runs list can call a run running after its jobs have all finished. The
// row reads it as finished (settledRuns), so a rerun does too.
func TestRerunFailedDefaultBranchChecks_ANewerRunWhoseJobsWereAllCancelledReplacesNothing(t *testing.T) {
	t.Parallel()
	s := &branchRerunServer{runs: []map[string]any{
		workflowRun(1, 1, "ci.yaml", "failure"),
		workflowRun(2, 2, "ci.yaml", "running"),
	}}
	client := s.startWithJobs(t, map[int][]map[string]any{2: {job(102, "cancelled")}})

	require.NoError(t, rerunBranch(t, client))

	assert.Equal(t, []string{"101"}, s.rerunsSeen())
}

func TestRerunFailedDefaultBranchChecks_ANewerRunStillGoingReplacesTheOlderOne(t *testing.T) {
	t.Parallel()
	s := &branchRerunServer{runs: []map[string]any{
		workflowRun(1, 1, "ci.yaml", "failure"),
		workflowRun(2, 2, "ci.yaml", "running"),
	}}
	client := s.startWithJobs(t, map[int][]map[string]any{2: {job(102, "running")}})

	assertNothingToRerunOnBranch(t, rerunBranch(t, client))

	assert.Empty(t, s.rerunsSeen())
}

func TestRerunFailedDefaultBranchChecks_ARunListedRunningWhoseJobFailedIsRerun(t *testing.T) {
	t.Parallel()
	s := &branchRerunServer{runs: []map[string]any{workflowRun(1, 1, "ci.yaml", "running")}}
	client := s.startWithJobs(t, map[int][]map[string]any{1: {job(101, "failure")}})

	require.NoError(t, rerunBranch(t, client))

	assert.Equal(t, []string{"101"}, s.rerunsSeen())
}

// A job list read in part can't call a run over, so the run stays running, as
// the row has it, and replaces the older one. Nor can it say the run has no
// failed job, so the rerun is an error rather than nothing to rerun.
func TestRerunFailedDefaultBranchChecks_ACutShortJobListDoesNotSettleARun(t *testing.T) {
	t.Parallel()
	s := &branchRerunServer{runs: []map[string]any{
		workflowRun(1, 1, "ci.yaml", "failure"),
		workflowRun(2, 2, "ci.yaml", "running"),
	}}
	s.listBody = map[int]string{2: `{"total_count":5,"jobs":[{"id":102,"name":"job-102","status":"cancelled"}]}`}

	err := rerunBranch(t, s.start(t))

	require.Error(t, err)
	assert.NotEqual(t, "no failed job to rerun on this branch", dashboard.ForgeMessage(err))
	assert.Empty(t, s.rerunsSeen())
}

// Forgejo grades a run with both a cancelled and a failed job as cancelled, so
// a rerun looks inside a cancelled run for the failed job.
func TestRerunFailedDefaultBranchChecks_RestartsTheFailedJobOfACancelledRun(t *testing.T) {
	t.Parallel()
	s := &branchRerunServer{runs: []map[string]any{workflowRun(1, 1, "ci.yaml", "cancelled")}}
	client := s.startWithJobs(t, map[int][]map[string]any{
		1: {job(101, "failure"), job(102, "cancelled")},
	})

	require.NoError(t, rerunBranch(t, client))

	assert.Equal(t, []string{"101"}, s.rerunsSeen())
}

func TestRerunFailedDefaultBranchChecks_LeavesAReplacedCancelledRunWithAFailedJobAlone(t *testing.T) {
	t.Parallel()
	s := &branchRerunServer{runs: []map[string]any{
		workflowRun(1, 1, "ci.yaml", "cancelled"),
		workflowRun(2, 2, "ci.yaml", "success"),
	}}
	client := s.startWithJobs(t, map[int][]map[string]any{
		1: {job(101, "failure"), job(102, "cancelled")},
	})

	assertNothingToRerunOnBranch(t, rerunBranch(t, client))

	assert.Empty(t, s.rerunsSeen())
}

func TestRerunFailedDefaultBranchChecks_ACancelledRunWithNoFailedJobIsNothingToRerun(t *testing.T) {
	t.Parallel()
	s := &branchRerunServer{runs: []map[string]any{workflowRun(1, 1, "ci.yaml", "cancelled")}}
	client := s.startWithJobs(t, map[int][]map[string]any{
		1: {job(101, "success"), job(102, "cancelled")},
	})

	assertNothingToRerunOnBranch(t, rerunBranch(t, client))

	assert.Empty(t, s.rerunsSeen())
}
