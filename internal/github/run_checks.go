package github

import (
	"cmp"
	"context"
	"fmt"
	"log/slog"
	"net/http"
	"path"
	"strings"

	"github.com/alrayyes/forge-dashboard/internal/dashboard"
	ghsdk "github.com/google/go-github/v75/github"
)

// RunChecks lists every job of the newest attempt of run, reading every page.
// The listing carries each job's steps, so the failed step costs no request of
// its own; the log excerpts of up to dashboard.MaxExcerptJobs failed jobs do.
func (c *Client) RunChecks(ctx context.Context, owner, name string, run dashboard.ScheduleRun, file string) ([]dashboard.Check, error) {
	apiPath := fmt.Sprintf("/repos/%s/%s/actions/runs/%d/jobs", owner, name, run.ID)
	opts := &ghsdk.ListWorkflowJobsOptions{}
	opts.PerPage = perPage
	stem := strings.TrimSuffix(file, path.Ext(file))
	var checks []dashboard.Check
	for range maxFailedJobPages {
		slog.Debug("github request", "method", http.MethodGet, "url", apiPath, "page", opts.Page)
		jobs, resp, err := c.restClient.Actions.ListWorkflowJobs(ctx, owner, name, run.ID, opts)
		if err != nil {
			return nil, asClientError(c.restError(ctx, http.MethodGet, apiPath, resp, err))
		}
		c.recordRESTSuccess(ctx, http.MethodGet, apiPath, resp)
		for _, job := range jobs.Jobs {
			checks = append(checks, jobCheck(job, run.ID, stem))
		}
		if resp.NextPage == 0 {
			c.addRunJobExcerpts(ctx, owner, name, checks)

			return checks, nil
		}
		opts.Page = resp.NextPage
	}

	return nil, &dashboard.RunTooLargeError{Reason: "This run has more jobs than the dashboard can read, so it can't list them."}
}

// jobCheck is one Actions job as a check.
func jobCheck(job *ghsdk.WorkflowJob, runID int64, stem string) dashboard.Check {
	state := dashboard.CheckStateOf(job.GetStatus(), job.GetConclusion())
	workflow := cmp.Or(job.GetWorkflowName(), stem)
	check := dashboard.Check{
		Name: job.GetName(), State: state, URL: job.GetHTMLURL(),
		JobID: job.GetID(), RunID: runID, HeadSHA: job.GetHeadSHA(),
		RunName: workflow, Workflow: workflow, RunAttempt: job.GetRunAttempt(),
		ReportedStatus: dashboard.UnknownWord(state, job.GetStatus()),
	}
	if job.GetStatus() == "completed" {
		check.ReportedConclusion = job.GetConclusion()
	}
	if started := job.GetStartedAt().Time; !started.IsZero() {
		check.StartedAt = &started
	}
	if done := job.GetCompletedAt().Time; !done.IsZero() {
		check.CompletedAt = &done
	}
	if state == dashboard.CheckFailure || state == dashboard.CheckTimedOut {
		for _, step := range job.Steps {
			if c := step.GetConclusion(); c == "failure" || c == "timed_out" {
				check.FailedStep = step.GetName()

				break
			}
		}
	}

	return check
}

// addRunJobExcerpts reads the end of the log of the first failed jobs.
func (c *Client) addRunJobExcerpts(ctx context.Context, owner, name string, checks []dashboard.Check) {
	read := 0
	for i := range checks {
		if checks[i].State != dashboard.CheckFailure && checks[i].State != dashboard.CheckTimedOut {
			continue
		}
		if read == dashboard.MaxExcerptJobs {
			return
		}
		read++
		checks[i].Excerpt = c.logExcerpt(ctx, owner, name, checks[i].JobID)
	}
}
