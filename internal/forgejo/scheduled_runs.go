package forgejo

import (
	"context"
	"encoding/json"
	"log/slog"
	"strings"

	"github.com/alrayyes/forge-dashboard/internal/dashboard"
)

// scheduleTrigger is the trigger_event of a run a schedule started. Its event
// field names what registered the schedule, usually a push, so it can't tell.
const scheduleTrigger = "schedule"

// SetScheduledRunRecorder makes ReadMainBranch hand r the newest finished
// scheduled run of each workflow its runs list holds, at no extra request.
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

// recordScheduledRuns records from runs, newest first, the newest finished
// scheduled run of each workflow.
func (c *Client) recordScheduledRuns(ctx context.Context, repo dashboard.RepoRef, runs []*branchRun) {
	if c.scheduledRuns == nil {
		return
	}
	recorded := map[string]bool{}
	for _, r := range runs {
		run, ok := r.scheduledRun(repo.FullName)
		if !ok || recorded[run.Workflow] {
			continue
		}
		recorded[run.Workflow] = true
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
