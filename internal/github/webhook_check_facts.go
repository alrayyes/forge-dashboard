package github

import (
	"encoding/json"
	"strings"
	"time"

	"github.com/alrayyes/forge-dashboard/internal/dashboard"
)

// readCheckFacts is what a check_run body says about its check, in no GitHub
// words. The body's own keys decide, not the event header: the signature covers
// the body only. A body that can't carry a whole fact gives none, and the
// delivery is fetched as it was.
//
// The run and its attempt come from the check's page address, as they do for a
// read of the same check. A check_run says nothing of what started the run, so
// the fact's event is empty here; see readRunStart.
func readCheckFacts(body []byte) []dashboard.CheckFact {
	var p struct {
		CheckRun *struct {
			ID         int64  `json:"id"`
			Name       string `json:"name"`
			Status     string `json:"status"`
			Conclusion string `json:"conclusion"`
			HeadSHA    string `json:"head_sha"`
			HTMLURL    string `json:"html_url"`
			// A time a delivery leaves out or nulls stays nil.
			StartedAt   *time.Time `json:"started_at"`
			CompletedAt *time.Time `json:"completed_at"`
			App         *struct {
				Slug string `json:"slug"`
			} `json:"app"`
		} `json:"check_run"`
		Repository struct {
			FullName string `json:"full_name"`
		} `json:"repository"`
	}
	if err := json.Unmarshal(body, &p); err != nil || p.CheckRun == nil || p.Repository.FullName == "" {
		return nil
	}
	run := p.CheckRun
	status, ok := checkStatusOf(run.Status)
	if run.Name == "" || !ok || !isCommitSHA(run.HeadSHA) || (status == dashboard.CheckStatusCompleted) == (run.Conclusion == "") {
		return nil
	}
	runID, attempt := runAndAttemptOf(run.HTMLURL)
	source := "workflow"
	var checkID, jobID int64
	if runID != 0 {
		jobID = run.ID
	} else {
		// No run to tell a rerun by: a rerun is a new check with its own id.
		checkID = run.ID
		if run.App == nil || run.App.Slug == "" {
			return nil
		}
		source = "app:" + run.App.Slug
	}

	return []dashboard.CheckFact{{
		Forge: dashboard.ForgeGitHub, Repo: p.Repository.FullName, Commit: strings.ToLower(run.HeadSHA),
		Source: source, Name: run.Name, RunID: runID, Attempt: attempt, CheckID: checkID,
		URL: run.HTMLURL, JobID: jobID, StartedAt: timeOf(run.StartedAt), CompletedAt: timeOf(run.CompletedAt),
		Status: status, Conclusion: dashboard.CheckConclusion(run.Conclusion),
	}}
}

// timeOf is a delivery's time, nil when it said none.
func timeOf(t *time.Time) *time.Time {
	if t == nil || t.IsZero() {
		return nil
	}

	return t
}

// readStatusFacts is what a status body says about its commit status, in the
// words a read of the same status gives. Each post of a status has its own,
// greater id, which orders them. A body that names no id, context, known state,
// commit or repository gives none.
func readStatusFacts(body []byte) []dashboard.CheckFact {
	var p struct {
		ID         int64  `json:"id"`
		Context    string `json:"context"`
		State      string `json:"state"`
		SHA        string `json:"sha"`
		Repository struct {
			FullName string `json:"full_name"`
		} `json:"repository"`
	}
	if err := json.Unmarshal(body, &p); err != nil || p.ID <= 0 || p.Context == "" ||
		p.Repository.FullName == "" || !isCommitSHA(p.SHA) {
		return nil
	}
	status, conclusion := dashboard.StatusFacts(checkStateFromCombinedState(p.State), "")
	if status == dashboard.CheckStatusUnknown {
		return nil
	}

	return []dashboard.CheckFact{{
		Forge: dashboard.ForgeGitHub, Repo: p.Repository.FullName, Commit: strings.ToLower(p.SHA),
		Source: dashboard.CheckSourceStatus, Name: p.Context, CheckID: p.ID,
		Status: status, Conclusion: conclusion,
	}}
}

// readRunStart is what a workflow_run body says started its run: the event a
// check_run of the same run leaves out. Nil unless the body names the
// repository, the run and the event.
func readRunStart(body []byte) *dashboard.RunStart {
	var p struct {
		WorkflowRun *struct {
			ID           int64  `json:"id"`
			Event        string `json:"event"`
			Name         string `json:"name"`
			DisplayTitle string `json:"display_title"`
			RunNumber    int64  `json:"run_number"`
		} `json:"workflow_run"`
		Repository struct {
			FullName string `json:"full_name"`
		} `json:"repository"`
	}
	if err := json.Unmarshal(body, &p); err != nil || p.WorkflowRun == nil || p.Repository.FullName == "" ||
		p.WorkflowRun.ID <= 0 || p.WorkflowRun.Event == "" {
		return nil
	}

	run := p.WorkflowRun
	start := &dashboard.RunStart{
		Forge: dashboard.ForgeGitHub, Repo: p.Repository.FullName, RunID: run.ID, Event: run.Event,
		RunName: run.Name, RunNumber: run.RunNumber,
	}
	// As a read does: the name is the workflow's only when it isn't the run's title.
	if run.DisplayTitle != "" && run.Name != run.DisplayTitle {
		start.Workflow = run.Name
	}

	return start
}

// checkStatusOf maps GitHub's word for how far a check got.
func checkStatusOf(word string) (dashboard.CheckStatus, bool) {
	switch word {
	case "queued", "requested", "pending":
		return dashboard.CheckStatusQueued, true
	case "waiting":
		return dashboard.CheckStatusWaiting, true
	case "in_progress":
		return dashboard.CheckStatusInProgress, true
	case "completed":
		return dashboard.CheckStatusCompleted, true
	}

	return "", false
}

// readRunFact is the state a workflow_run body gives its run, for the run
// ledger. Nil unless the body names the repository, the run and a commit. A run
// is held when GitHub says it waits, or ends in action_required, or the action
// itself is action_required, which is how a body that leaves the state out says
// it. A status the body doesn't give is taken from the action.
func readRunFact(action string, body []byte) *dashboard.RunFact {
	var p struct {
		WorkflowRun *struct {
			ID         int64  `json:"id"`
			HeadSHA    string `json:"head_sha"`
			Status     string `json:"status"`
			Conclusion string `json:"conclusion"`
			RunAttempt int64  `json:"run_attempt"`
		} `json:"workflow_run"`
		Repository struct {
			FullName string `json:"full_name"`
		} `json:"repository"`
	}
	if err := json.Unmarshal(body, &p); err != nil || p.WorkflowRun == nil || p.Repository.FullName == "" ||
		p.WorkflowRun.ID <= 0 || !isCommitSHA(p.WorkflowRun.HeadSHA) {
		return nil
	}

	run := p.WorkflowRun
	fact := &dashboard.RunFact{
		Forge: dashboard.ForgeGitHub, Repo: p.Repository.FullName, Commit: strings.ToLower(run.HeadSHA),
		RunID: run.ID, Attempt: run.RunAttempt, Conclusion: dashboard.CheckConclusion(run.Conclusion),
	}
	status, ok := checkStatusOf(run.Status)
	if !ok {
		status, _ = checkStatusOf(action)
	}
	if action == "action_required" || run.Status == "action_required" {
		status, fact.Conclusion = dashboard.CheckStatusWaiting, "action_required"
	}
	if status == "" {
		return nil
	}
	fact.Status = status
	if status != dashboard.CheckStatusCompleted && !fact.Held() {
		fact.Conclusion = ""
	}

	return fact
}
