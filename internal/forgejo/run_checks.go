package forgejo

import (
	"context"
	"strings"

	gitea "code.gitea.io/sdk/gitea"
	"github.com/alrayyes/forge-dashboard/internal/dashboard"
)

// RunChecks lists every job of run, built as the default branch's checks are
// (branchChecks). The run's own facts come from the caller, so it costs one
// request per page of jobs, plus the job reads addJobTimes needs. The job list
// is read each time: after a rerun the run the caller holds can still name the
// old start and stop, which the kept lists are keyed by.
func (c *Client) RunChecks(ctx context.Context, owner, name string, run dashboard.ScheduleRun, file string) ([]dashboard.Check, error) {
	c = c.withContext(ctx)

	jobs, whole, err := c.walkActionRunJobs(ctx, owner, name, run.ID)
	if err != nil {
		return nil, err
	}
	if !whole {
		return nil, &dashboard.RunTooLargeError{Reason: "This run has more jobs than the dashboard can read, so it can't list them."}
	}
	if len(jobs) == 0 {
		return nil, nil
	}

	listed := &branchRun{
		ID: run.ID, WorkflowID: file, Status: scheduleRunWord(run.Status),
		StartedAt: run.StartedAt, StoppedAt: run.FinishedAt,
	}
	byRun := map[int64][]*gitea.ActionWorkflowJob{run.ID: jobs}
	checks := branchChecks([]*branchRun{listed}, byRun)
	for i := range checks {
		checks[i].HeadSHA = run.Commit
	}
	ref := dashboard.RepoRef{FullName: strings.Join([]string{owner, name}, "/"), Owner: owner, Name: name}
	keys := jobExcerptKeys(ref, byRun)
	c.addJobTimes(ctx, owner, name, checks, keys)
	c.rememberFailedJobs(owner, name, checks, keys)

	return checks, nil
}

// scheduleRunWord is the Forgejo status word for a stored run's status.
func scheduleRunWord(status dashboard.ScheduleRunStatus) string {
	switch status {
	case dashboard.ScheduleRunSuccess:
		return "success"
	case dashboard.ScheduleRunFailure:
		return "failure"
	case dashboard.ScheduleRunCancelled:
		return "cancelled"
	case dashboard.ScheduleRunSkipped:
		return "skipped"
	case dashboard.ScheduleRunQueued:
		return "waiting"
	case dashboard.ScheduleRunAwaitingApproval:
		return "blocked"
	case dashboard.ScheduleRunRunning:
		return "running"
	case dashboard.ScheduleRunOther:
		return "unknown"
	}

	return "unknown"
}
