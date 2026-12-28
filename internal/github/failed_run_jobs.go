package github

import (
	"context"
	"fmt"
	"log/slog"
	"net/http"

	"github.com/alrayyes/forge-dashboard/internal/dashboard"
	ghsdk "github.com/google/go-github/v75/github"
)

// maxFailedJobPages bounds the walk through a run's jobs.
const maxFailedJobPages = 20

// FailedRunJobs lists the jobs of the newest attempt of run runID that failed
// or ran out of time, reading every page of its jobs.
func (c *Client) FailedRunJobs(ctx context.Context, owner, name string, runID int64) ([]dashboard.FailedJob, error) {
	path := fmt.Sprintf("/repos/%s/%s/actions/runs/%d/jobs", owner, name, runID)
	opts := &ghsdk.ListWorkflowJobsOptions{}
	opts.PerPage = perPage
	var failed []dashboard.FailedJob
	for range maxFailedJobPages {
		slog.Debug("github request", "method", http.MethodGet, "url", path, "page", opts.Page)
		jobs, resp, err := c.restClient.Actions.ListWorkflowJobs(ctx, owner, name, runID, opts)
		if err != nil {
			return nil, asClientError(c.restError(ctx, http.MethodGet, path, resp, err))
		}
		c.recordRESTSuccess(ctx, http.MethodGet, path, resp)
		for _, job := range jobs.Jobs {
			switch dashboard.CheckStateOf(job.GetStatus(), job.GetConclusion()) {
			case dashboard.CheckFailure, dashboard.CheckTimedOut:
			default:
				continue
			}
			one := dashboard.FailedJob{JobID: job.GetID(), Name: job.GetName(), Attempt: job.GetRunAttempt()}
			if done := job.GetCompletedAt().Time; !done.IsZero() {
				done = done.UTC()
				one.CompletedAt = &done
			}
			failed = append(failed, one)
		}
		if resp.NextPage == 0 {
			return failed, nil
		}
		opts.Page = resp.NextPage
	}
	if len(failed) == 0 {
		return nil, &dashboard.RunTooLargeError{Reason: "This run has more jobs than the dashboard can read, so it can't tell which failed."}
	}

	return failed, nil
}
