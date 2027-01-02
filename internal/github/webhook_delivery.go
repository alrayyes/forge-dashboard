package github

import (
	"encoding/json"
	"net/http"

	"github.com/alrayyes/forge-dashboard/internal/dashboard"
)

// ReadDelivery reads a verified delivery's headers and body. What happened comes
// from the body's own keys: the signature covers the body, not the headers.
func ReadDelivery(h http.Header, body []byte) dashboard.Delivery {
	id, event := WebhookDelivery(h)
	d := dashboard.Delivery{ID: id, Event: event, Action: readAction(body), Class: dashboard.EventClassOther}
	if event == "installation" || event == "installation_repositories" {
		d.Installation = readInstallation(event, body)
	}
	d.InstallationID = readInstallationID(body)
	d.Owner, d.Name, d.FullName = readRepository(body)
	d.PullRequest = readPullRequest(body)
	if d.PullRequest != 0 {
		d.Closed = d.Action == "closed"
		d.Reopened = d.Action == "reopened"
	}
	classify(&d, body)
	if change, ok := WebhookChange(body); ok {
		d.Change = &change
	}
	d.CheckFacts = append(readCheckFacts(body), readStatusFacts(body)...)
	d.RunStart = readRunStart(body)
	d.RunCommit = readRunCommit(body)
	d.Run = readRunFact(d.Action, body)
	d.Scheduled = readScheduledRun(d.Action, body)
	d.WorkflowRun = readWorkflowRun(body, d.FullName)
	d.Approval = readApprovalSignal(body)
	handling, declared := webhookHandlings.Find(event, d.Action)
	if !declared {
		d.FallBack(event)

		return d
	}
	d.UnnamedItems = (d.Change == nil || d.Change.OnlyMilestone()) && dashboard.ReachesItems(handling.Reaches)

	return d
}

// readWorkflowRun is the workflow a workflow_run body reports a run of, nil
// when it isn't one or names no repository.
func readWorkflowRun(body []byte, fullName string) *dashboard.WorkflowRunSeen {
	var p struct {
		WorkflowRun *struct {
			Path string `json:"path"`
		} `json:"workflow_run"`
	}
	if err := json.Unmarshal(body, &p); err != nil || p.WorkflowRun == nil || fullName == "" {
		return nil
	}
	seen := &dashboard.WorkflowRunSeen{Forge: dashboard.ForgeGitHub, Repo: fullName}
	if p.WorkflowRun.Path != "" {
		seen.Workflow = dashboard.ScheduledWorkflow(p.WorkflowRun.Path)
	}

	return seen
}

// readInstallationID is the installation an App's delivery was sent for.
func readInstallationID(body []byte) int64 {
	var p struct {
		Installation struct {
			ID int64 `json:"id"`
		} `json:"installation"`
	}
	if err := json.Unmarshal(body, &p); err != nil {
		return 0
	}

	return p.Installation.ID
}

// readInstallation is what an App installation delivery says. The zero value is
// one that can't be read.
func readInstallation(event string, body []byte) *dashboard.InstallationEvent {
	var p struct {
		Action       string `json:"action"`
		Installation struct {
			ID int64 `json:"id"`
		} `json:"installation"`
	}
	if err := json.Unmarshal(body, &p); err != nil || p.Installation.ID <= 0 {
		return &dashboard.InstallationEvent{}
	}
	in := &dashboard.InstallationEvent{ID: p.Installation.ID, Kind: dashboard.InstallationUnchanged}
	if event == "installation_repositories" {
		in.Kind = dashboard.InstallationRepositoriesChanged

		return in
	}
	switch p.Action {
	case "created":
		in.Kind = dashboard.InstallationCreated
	case "deleted":
		in.Kind = dashboard.InstallationDeleted
	case "suspend":
		in.Kind = dashboard.InstallationSuspended
	case "unsuspend":
		in.Kind = dashboard.InstallationUnsuspended
	case "new_permissions_accepted":
		in.Kind = dashboard.InstallationPermissionsAccepted
	}

	return in
}

func readAction(body []byte) string {
	var p struct {
		Action string `json:"action"`
	}
	if err := json.Unmarshal(body, &p); err != nil {
		return ""
	}

	return p.Action
}

// readRepository is the repository the body names, all empty unless it names it
// in full. A ping may name none.
func readRepository(body []byte) (owner, name, fullName string) {
	var p struct {
		Repository struct {
			FullName string `json:"full_name"`
			Name     string `json:"name"`
			Owner    struct {
				Login string `json:"login"`
			} `json:"owner"`
		} `json:"repository"`
	}
	if err := json.Unmarshal(body, &p); err != nil {
		return "", "", ""
	}
	r := p.Repository
	if r.FullName == "" || r.Name == "" || r.Owner.Login == "" {
		return "", "", ""
	}

	return r.Owner.Login, r.Name, r.FullName
}

// readPullRequest is the number of the pull request the body is about, or 0.
func readPullRequest(body []byte) int {
	var p struct {
		PullRequest *struct {
			Number int `json:"number"`
		} `json:"pull_request"`
	}
	if err := json.Unmarshal(body, &p); err != nil || p.PullRequest == nil {
		return 0
	}

	return p.PullRequest.Number
}

// classify sets what d proves arrives. A check delivery counts only when its
// body names a commit where that event keeps it, since a signed body can be
// replayed under another header. check_suite is not one: check_run already
// reports every run and rerun.
func classify(d *dashboard.Delivery, body []byte) {
	switch d.Event {
	case "pull_request":
		d.Class = dashboard.EventClassPullRequest
	case "check_run", "status":
		if sha, ok := checkCommit(d.Event, body); ok {
			d.Class, d.CheckCommit = dashboard.EventClassCheck, sha
		}
	}
}

// checkCommit is the commit a check delivery is about, read from the object that
// event is about.
func checkCommit(event string, body []byte) (string, bool) {
	var p struct {
		CheckRun *struct {
			HeadSHA string `json:"head_sha"`
		} `json:"check_run"`
		SHA string `json:"sha"`
	}
	if err := json.Unmarshal(body, &p); err != nil {
		return "", false
	}
	var sha string
	switch {
	case event == "status":
		sha = p.SHA
	case p.CheckRun != nil:
		sha = p.CheckRun.HeadSHA
	}

	return sha, isCommitSHA(sha)
}

// readRunCommit is the commit a workflow_run body names, empty unless the body
// is about a run and names one that looks like a commit.
func readRunCommit(body []byte) string {
	var p struct {
		WorkflowRun *struct {
			HeadSHA string `json:"head_sha"`
		} `json:"workflow_run"`
	}
	if err := json.Unmarshal(body, &p); err != nil || p.WorkflowRun == nil || !isCommitSHA(p.WorkflowRun.HeadSHA) {
		return ""
	}

	return p.WorkflowRun.HeadSHA
}

// isCommitSHA reports whether s looks like a git object id: 7 to 64 hex digits.
func isCommitSHA(s string) bool {
	if len(s) < 7 || len(s) > 64 {
		return false
	}
	for _, r := range s {
		if (r < '0' || r > '9') && (r < 'a' || r > 'f') && (r < 'A' || r > 'F') {
			return false
		}
	}

	return true
}
