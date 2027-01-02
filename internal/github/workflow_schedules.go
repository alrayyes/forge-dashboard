package github

import (
	"cmp"
	"context"
	"errors"
	"fmt"
	"log/slog"
	"net/http"
	"net/url"
	"path"
	"slices"
	"time"

	"github.com/alrayyes/forge-dashboard/internal/dashboard"
	ghsdk "github.com/google/go-github/v75/github"
)

// ReadsSchedules implements dashboard.ScheduleLister.
func (c *Client) ReadsSchedules() bool { return true }

// ListWorkflowSchedules implements dashboard.ScheduleLister. Every request is
// a conditional one, so a repository where nothing changed costs no rate limit.
func (c *Client) ListWorkflowSchedules(ctx context.Context, owner, name string) ([]dashboard.WorkflowSchedule, error) {
	files, err := c.workflowFiles(ctx, owner, name, "")
	if err != nil {
		return nil, err
	}
	found, err := c.workflows.Scheduled(files, c.readWorkflowFile(ctx, owner, name, ""))
	if err != nil || len(found) == 0 {
		//nolint:wrapcheck // the read's error is already the forge's own
		return found, err
	}
	states, err := c.workflowStates(ctx, owner, name)
	if err != nil {
		return nil, err
	}
	listed := found[:0]
	for _, wf := range found {
		state, ok := states[wf.File]
		if state == "deleted" {
			continue
		}
		wf.State = dashboard.WorkflowStateUnknown
		if ok {
			wf.State = workflowState(state)
		}
		wf.URL = workflowURL(owner, name, wf.File)
		listed = append(listed, wf)
	}

	return listed, nil
}

// workflowStates is each registered workflow's state, by file name. Only the
// workflows of the repository's own directory count.
func (c *Client) workflowStates(ctx context.Context, owner, name string) (map[string]string, error) {
	apiPath := fmt.Sprintf("/repos/%s/%s/actions/workflows", owner, name)
	states := map[string]string{}
	options := &ghsdk.ListOptions{PerPage: perPage}
	for {
		slog.Debug("github request", "method", http.MethodGet, "url", apiPath)
		page, resp, err := c.restClient.Actions.ListWorkflows(ctx, owner, name, options)
		if err != nil {
			return nil, asClientError(c.restError(ctx, http.MethodGet, apiPath, resp, err))
		}
		c.recordRESTSuccess(ctx, http.MethodGet, apiPath, resp)
		for _, wf := range page.Workflows {
			if path.Dir(wf.GetPath()) == workflowDir {
				states[path.Base(wf.GetPath())] = wf.GetState()
			}
		}
		if resp.NextPage == 0 {
			return states, nil
		}
		options.Page = resp.NextPage
	}
}

func workflowState(state string) dashboard.WorkflowState {
	switch state {
	case "active":
		return dashboard.WorkflowActive
	case "disabled_inactivity":
		return dashboard.WorkflowDisabledInactivity
	case "disabled_manually":
		return dashboard.WorkflowDisabledManually
	case "disabled_fork":
		return dashboard.WorkflowDisabledFork
	default:
		return dashboard.WorkflowStateUnknown
	}
}

var errNoRunList = errors.New("github: no run list in the reply")

// LastScheduledRun implements dashboard.ScheduleLister.
func (c *Client) LastScheduledRun(ctx context.Context, owner, name, file string) (*dashboard.ScheduleRun, error) {
	return c.newestRunOf(ctx, owner, name, file, &ghsdk.ListWorkflowRunsOptions{Event: "schedule"})
}

// LastHandRun implements dashboard.ScheduleLister. The newest one is asked for
// whatever since is: it is one conditional request either way.
func (c *Client) LastHandRun(ctx context.Context, owner, name, file, branch string, _ time.Time) (*dashboard.ScheduleRun, error) {
	run, err := c.newestRunOf(ctx, owner, name, file,
		&ghsdk.ListWorkflowRunsOptions{Event: "workflow_dispatch", Branch: branch})
	if run != nil {
		run.Branch = branch
	}

	return run, err
}

// newestRunOf is the workflow's newest run that opts picks, nil when there is
// none.
func (c *Client) newestRunOf(ctx context.Context, owner, name, file string, opts *ghsdk.ListWorkflowRunsOptions) (*dashboard.ScheduleRun, error) {
	opts.PerPage = 1
	runs, err := c.listRunsOf(ctx, owner, name, file, opts)
	if err != nil || len(runs) == 0 {
		return nil, err
	}

	return scheduleRun(runs[0]), nil
}

// listRunsOf is the workflow's runs that opts picks, newest first, in one
// request.
func (c *Client) listRunsOf(ctx context.Context, owner, name, file string, opts *ghsdk.ListWorkflowRunsOptions) ([]*ghsdk.WorkflowRun, error) {
	apiPath := fmt.Sprintf("/repos/%s/%s/actions/workflows/%s/runs?event=%s", owner, name, file, opts.Event)
	if opts.Branch != "" {
		apiPath += "&branch=" + url.QueryEscape(opts.Branch)
	}
	slog.Debug("github request", "method", http.MethodGet, "url", apiPath)
	runs, resp, err := c.restClient.Actions.ListWorkflowRunsByFileName(ctx, owner, name, file, opts)
	if err != nil {
		return nil, asClientError(c.restError(ctx, http.MethodGet, apiPath, resp, err))
	}
	c.recordRESTSuccess(ctx, http.MethodGet, apiPath, resp)
	if runs == nil {
		return nil, errNoRunList
	}

	return runs.WorkflowRuns, nil
}

// WorkflowRunHistory implements dashboard.ScheduleHistorian. GitHub filters by
// one event at a time, so the scheduled runs and the runs by hand are read
// separately, from every branch, and merged.
func (c *Client) WorkflowRunHistory(ctx context.Context, owner, name, file string) (dashboard.ScheduleHistory, error) {
	runs := []dashboard.HistoryRun{}
	for _, trigger := range []dashboard.ScheduleRunTrigger{dashboard.TriggerSchedule, dashboard.TriggerHand} {
		found, err := c.listRunsOf(ctx, owner, name, file, &ghsdk.ListWorkflowRunsOptions{
			Event: string(trigger), PerPage: dashboard.ScheduleHistoryRuns,
		})
		if err != nil {
			return dashboard.ScheduleHistory{}, err
		}
		for _, r := range found {
			run := dashboard.HistoryRun{ScheduleRun: *scheduleRun(r), Trigger: trigger}
			if trigger == dashboard.TriggerHand {
				run.Actor, run.Branch = r.GetActor().GetLogin(), r.GetHeadBranch()
			}
			runs = append(runs, run)
		}
	}
	slices.SortFunc(runs, func(a, b dashboard.HistoryRun) int {
		return cmp.Or(b.CreatedAt.Compare(a.CreatedAt), cmp.Compare(b.ID, a.ID))
	})

	return dashboard.ScheduleHistory{
		URL:  workflowURL(owner, name, file),
		Runs: runs[:min(len(runs), dashboard.ScheduleHistoryRuns)],
	}, nil
}

func scheduleRun(r *ghsdk.WorkflowRun) *dashboard.ScheduleRun {
	run := &dashboard.ScheduleRun{
		ID: r.GetID(), URL: r.GetHTMLURL(), Commit: r.GetHeadSHA(),
		Status:    scheduleRunStatus(r.GetStatus(), r.GetConclusion()),
		CreatedAt: r.GetCreatedAt().UTC(),
		StartedAt: r.GetRunStartedAt().UTC(),
	}
	if r.GetStatus() == "completed" {
		run.FinishedAt = r.GetUpdatedAt().UTC()
	}

	return run
}

func scheduleRunStatus(status, conclusion string) dashboard.ScheduleRunStatus {
	switch status {
	case "in_progress":
		return dashboard.ScheduleRunRunning
	case "queued", "requested", "pending":
		return dashboard.ScheduleRunQueued
	case "waiting":
		return dashboard.ScheduleRunAwaitingApproval
	}
	switch conclusion {
	case "success":
		return dashboard.ScheduleRunSuccess
	case "failure", "timed_out", "startup_failure":
		return dashboard.ScheduleRunFailure
	case "cancelled":
		return dashboard.ScheduleRunCancelled
	case "skipped":
		return dashboard.ScheduleRunSkipped
	case "action_required":
		return dashboard.ScheduleRunAwaitingApproval
	default:
		return dashboard.ScheduleRunOther
	}
}
