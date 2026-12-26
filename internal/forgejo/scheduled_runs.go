package forgejo

import (
	"context"
	"encoding/json"
	"log/slog"
	"slices"
	"strings"

	"github.com/alrayyes/forge-dashboard/internal/dashboard"
)

// scheduleTrigger is the trigger_event of a run a schedule started. Its event
// field names what registered the schedule, usually a push, so it can't tell.
const scheduleTrigger = "schedule"

// SetScheduledRunRecorder makes ReadMainBranch hand r the finished
// scheduled runs of each workflow its runs list holds, at no extra request.
func (c *Client) SetScheduledRunRecorder(r dashboard.ScheduledRunRecorder) {
	c.scheduledRuns = r
}

// scheduledRun is r as a finished scheduled run of repo, false when no schedule
// started it or it says nothing of its workflow.
func (r *branchRun) scheduledRun(repo string) (dashboard.ScheduledRun, bool) {
	workflow := dashboard.ScheduledWorkflow(r.WorkflowID)
	failed, known := dashboard.ScheduledOutcome(dashboard.CheckConclusion(r.Status))
	if r.TriggerEvent != scheduleTrigger || !known || workflow == "" || r.ID <= 0 || repo == "" {
		return dashboard.ScheduledRun{}, false
	}

	return dashboard.ScheduledRun{
		Forge: dashboard.ForgeForgejo, Repo: repo, Workflow: workflow, RunID: r.ID, Failed: failed,
		URL: r.HTMLURL, Commit: strings.ToLower(r.CommitSHA), FinishedAt: r.StoppedAt.UTC(),
	}, true
}

// recordScheduledRuns records from runs, newest first, each workflow's finished
// scheduled runs back to the newest that passed, oldest first.
func (c *Client) recordScheduledRuns(ctx context.Context, repo dashboard.RepoRef, runs []*branchRun) {
	if c.scheduledRuns == nil {
		return
	}
	passed := map[string]bool{}
	var since []dashboard.ScheduledRun
	for _, r := range runs {
		run, ok := r.scheduledRun(repo.FullName)
		if !ok || passed[run.Workflow] {
			continue
		}
		passed[run.Workflow] = !run.Failed
		since = append(since, run)
	}
	for _, run := range slices.Backward(since) {
		if err := c.scheduledRuns.RecordScheduledRun(ctx, run); err != nil {
			slog.Warn("storing a scheduled run failed", "forge", dashboard.ForgeForgejo, "repo", repo.FullName, "error", err)
		}
	}
}

// readScheduledRun is the finished scheduled run an Actions run delivery
// reports, nil for any other delivery.
func readScheduledRun(body []byte, fullName string) *dashboard.ScheduledRun {
	var p struct {
		Run *branchRun `json:"run"`
	}
	if json.Unmarshal(body, &p) != nil || p.Run == nil {
		return nil
	}
	run, ok := p.Run.scheduledRun(fullName)
	if !ok {
		return nil
	}

	return &run
}
