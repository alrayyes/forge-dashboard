package forgejo

import (
	"context"
	"errors"
	"fmt"
	"log/slog"
	"net/http"
	"net/url"
	"strings"
	"time"

	"github.com/alrayyes/forge-dashboard/internal/dashboard"
)

const (
	// scheduleRunPage is the most runs Forgejo sends in one page as it is
	// set up by default.
	scheduleRunPage = 50
	// scheduleRunPages bounds how far down a workflow's runs a scheduled one
	// is looked for.
	scheduleRunPages = 3
)

// ReadsSchedules implements dashboard.ScheduleLister.
func (c *Client) ReadsSchedules() bool { return true }

// ListWorkflowSchedules implements dashboard.ScheduleLister. Forgejo's API has
// no workflow state, so each is unknown.
func (c *Client) ListWorkflowSchedules(ctx context.Context, owner, name string) ([]dashboard.WorkflowSchedule, error) {
	c = c.withContext(ctx)

	dir, files, err := c.workflowFiles(ctx, owner, name, "")
	if err != nil || dir == "" {
		return nil, err
	}
	found, err := c.workflows.Scheduled(files, c.readWorkflowFile(ctx, owner, name, dir, ""))
	if err != nil {
		//nolint:wrapcheck // the read's error is already the forge's own
		return nil, err
	}
	for i := range found {
		found[i].State = dashboard.WorkflowStateUnknown
		found[i].URL = c.workflowURL(owner, name, found[i].File)
	}

	return found, nil
}

// scheduleBranchRun is a run of the list, with whether it waits for a person.
type scheduleBranchRun struct {
	branchRun
	NeedApproval bool `json:"need_approval"`
}

// LastScheduledRun implements dashboard.ScheduleLister. Forgejo can't filter
// its runs by what started them, so the workflow's runs are read newest first
// until one a schedule started turns up.
func (c *Client) LastScheduledRun(ctx context.Context, owner, name, file string) (*dashboard.ScheduleRun, error) {
	return c.newestRunOf(ctx, owner, name, file, runFilter{trigger: scheduleTrigger})
}

// LastHandRun implements dashboard.ScheduleLister, stopping at the first run
// made before since. One further down than the pages read counts as none.
// Forgejo ignores a branch filter, so a run's branch is matched here.
func (c *Client) LastHandRun(ctx context.Context, owner, name, file, branch string, since time.Time) (*dashboard.ScheduleRun, error) {
	run, err := c.newestRunOf(ctx, owner, name, file, runFilter{trigger: "workflow_dispatch", branch: branch, since: since})
	if errors.Is(err, dashboard.ErrScheduledRunOutOfReach) {
		return nil, nil //nolint:nilnil // see above
	}
	if run != nil {
		run.Branch = branch
	}

	return run, err
}

// runFilter is which of a workflow's runs is looked for. An empty branch is
// any, and a zero since any time.
type runFilter struct {
	trigger, branch string
	since           time.Time
}

// newestRunOf is the workflow's newest run that want picks, nil when there is
// none made since its time.
func (c *Client) newestRunOf(ctx context.Context, owner, name, file string, want runFilter) (*dashboard.ScheduleRun, error) {
	c = c.withContext(ctx)

	seen := 0
	for page := 1; page <= scheduleRunPages; page++ {
		path := fmt.Sprintf("/repos/%s/%s/actions/runs?workflow_id=%s&limit=%d&page=%d", owner, name, url.QueryEscape(file), scheduleRunPage, page)
		var list struct {
			WorkflowRuns []*scheduleBranchRun `json:"workflow_runs"`
			TotalCount   int                  `json:"total_count"`
		}
		slog.Debug("forgejo request", "method", http.MethodGet, "url", path)
		body, resp, err := c.rawRequest(ctx, http.MethodGet, path, nil)
		if err != nil {
			return nil, c.forgejoError(ctx, http.MethodGet, path, resp, err)
		}
		if err := decodeRaw(ctx, path, resp, body, &list); err != nil {
			return nil, fmt.Errorf("forgejo: unmarshal action runs response: %w", err)
		}
		if run, done := firstRunOf(list.WorkflowRuns, file, want); done {
			return run, nil
		}
		seen += len(list.WorkflowRuns)
		if len(list.WorkflowRuns) == 0 || seen >= list.TotalCount {
			return nil, nil //nolint:nilnil // no such run is an answer, not a failure
		}
	}

	return nil, dashboard.ErrScheduledRunOutOfReach
}

// firstRunOf looks through a page, newest first, for the file's run that want
// picks. done says the search is over: that run is found, or one made before
// want.since is reached and every run below it is older still.
func firstRunOf(runs []*scheduleBranchRun, file string, want runFilter) (*dashboard.ScheduleRun, bool) {
	for _, r := range runs {
		if r.CreatedAt.Unix() > 0 && r.CreatedAt.Before(want.since) {
			return nil, true
		}
		if r.TriggerEvent == want.trigger && (want.branch == "" || r.Ref == want.branch) &&
			dashboard.ScheduledWorkflow(r.WorkflowID) == file {
			return r.scheduleRun(), true
		}
	}

	return nil, false
}

func (r *scheduleBranchRun) scheduleRun() *dashboard.ScheduleRun {
	run := &dashboard.ScheduleRun{
		ID: r.ID, URL: r.HTMLURL, Commit: strings.ToLower(r.CommitSHA),
		Status: r.scheduleRunStatus(), CreatedAt: r.CreatedAt.UTC(), StartedAt: r.StartedAt.UTC(),
	}
	// Forgejo writes a time that hasn't come as the epoch.
	if r.StartedAt.Unix() <= 0 {
		run.StartedAt = time.Time{}
	}
	if r.CreatedAt.Unix() <= 0 {
		run.CreatedAt = time.Time{}
	}
	switch run.Status {
	case dashboard.ScheduleRunSuccess, dashboard.ScheduleRunFailure, dashboard.ScheduleRunCancelled, dashboard.ScheduleRunSkipped:
		run.FinishedAt = r.StoppedAt.UTC()
	case dashboard.ScheduleRunQueued, dashboard.ScheduleRunRunning, dashboard.ScheduleRunAwaitingApproval, dashboard.ScheduleRunOther:
	}

	return run
}

func (r *scheduleBranchRun) scheduleRunStatus() dashboard.ScheduleRunStatus {
	switch r.Status {
	case "success":
		return dashboard.ScheduleRunSuccess
	case "failure":
		return dashboard.ScheduleRunFailure
	case "cancelled":
		return dashboard.ScheduleRunCancelled
	case "skipped":
		return dashboard.ScheduleRunSkipped
	case "running":
		return dashboard.ScheduleRunRunning
	case "waiting", "blocked":
		if r.NeedApproval {
			return dashboard.ScheduleRunAwaitingApproval
		}

		return dashboard.ScheduleRunQueued
	default:
		return dashboard.ScheduleRunOther
	}
}
