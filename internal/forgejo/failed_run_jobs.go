package forgejo

import (
	"context"

	"github.com/alrayyes/forge-dashboard/internal/dashboard"
)

// FailedRunJobs lists the jobs of run runID that failed. A Forgejo with no job
// list route answers a not-found error.
func (c *Client) FailedRunJobs(ctx context.Context, owner, name string, runID int64) ([]dashboard.FailedJob, error) {
	jobs, whole, err := c.walkActionRunJobs(ctx, owner, name, runID)
	if err != nil {
		return nil, err
	}
	var failed []dashboard.FailedJob
	for _, job := range jobs {
		if checkStateFromWorkflowStatus(job.Status) != dashboard.CheckFailure {
			continue
		}
		one := dashboard.FailedJob{JobID: job.ID, Name: job.Name, Attempt: job.RunAttempt}
		if !job.CompletedAt.IsZero() {
			done := job.CompletedAt.UTC()
			one.CompletedAt = &done
		}
		failed = append(failed, one)
	}
	if !whole && len(failed) == 0 {
		return nil, &dashboard.RunTooLargeError{Reason: "This run has more jobs than the dashboard can read, so it can't tell which failed."}
	}

	return failed, nil
}
