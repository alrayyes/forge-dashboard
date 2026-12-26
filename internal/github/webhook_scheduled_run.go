package github

import (
	"encoding/json"
	"strings"
	"time"

	"github.com/alrayyes/forge-dashboard/internal/dashboard"
)

// readScheduledRun is the finished scheduled run a workflow_run body reports.
// Nil unless a schedule started the run, it has completed and it passed or
// failed, and the body names the repository, the run and its workflow.
func readScheduledRun(action string, body []byte) *dashboard.ScheduledRun {
	var p struct {
		WorkflowRun *struct {
			ID         int64     `json:"id"`
			Event      string    `json:"event"`
			Path       string    `json:"path"`
			HeadSHA    string    `json:"head_sha"`
			Conclusion string    `json:"conclusion"`
			HTMLURL    string    `json:"html_url"`
			UpdatedAt  time.Time `json:"updated_at"`
		} `json:"workflow_run"`
		Repository struct {
			FullName string `json:"full_name"`
		} `json:"repository"`
	}
	if action != "completed" || json.Unmarshal(body, &p) != nil || p.WorkflowRun == nil {
		return nil
	}
	run := p.WorkflowRun
	workflow := dashboard.ScheduledWorkflow(run.Path)
	failed, known := dashboard.ScheduledOutcome(dashboard.CheckConclusion(run.Conclusion))
	if run.Event != "schedule" || !known || workflow == "" || run.ID <= 0 || p.Repository.FullName == "" {
		return nil
	}

	return &dashboard.ScheduledRun{
		Forge: dashboard.ForgeGitHub, Repo: p.Repository.FullName, Workflow: workflow, RunID: run.ID,
		Failed: failed, URL: run.HTMLURL, Commit: strings.ToLower(run.HeadSHA), FinishedAt: run.UpdatedAt.UTC(),
	}
}
