package forgejo

import (
	"encoding/json"
	"net/http"
	"strings"

	"github.com/alrayyes/forge-dashboard/internal/dashboard"
)

// ReadDelivery reads a verified delivery's headers and body. What happened comes
// from the body's own keys: the signature covers the body, not the headers.
// Forgejo has no app installations.
func ReadDelivery(h http.Header, body []byte) dashboard.Delivery {
	id, event := WebhookDelivery(h)
	d := dashboard.Delivery{ID: id, Event: event, Action: readAction(body), Class: dashboard.EventClassOther}
	d.Owner, d.Name, d.FullName = readRepository(body)
	d.Instance = readInstance(body)
	d.PullRequest = readPullRequest(body)
	if d.PullRequest != 0 {
		d.Closed = d.Action == "closed"
		d.Reopened = d.Action == "reopened"
	}
	classify(&d, body)
	d.Run = readRunFact(body, d.FullName)
	d.Scheduled = readScheduledRun(body, d.FullName)
	d.WorkflowRun = readWorkflowRun(body, d.FullName)
	if change, ok := WebhookChange(body); ok {
		d.Change = &change
	}
	declaredAs := webhookEventType(h, event)
	if _, declared := webhookHandlings.Find(declaredAs, d.Action); !declared {
		d.FallBack(declaredAs)
	}

	return d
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

// readWorkflowRun is the workflow a run body reports a run of, nil when it
// isn't one or names no repository.
func readWorkflowRun(body []byte, fullName string) *dashboard.WorkflowRunSeen {
	var p struct {
		Run *struct {
			ID         int64  `json:"id"`
			WorkflowID string `json:"workflow_id"`
		} `json:"run"`
	}
	if err := json.Unmarshal(body, &p); err != nil || p.Run == nil || p.Run.ID <= 0 || p.Run.WorkflowID == "" || fullName == "" {
		return nil
	}

	return &dashboard.WorkflowRunSeen{Forge: dashboard.ForgeForgejo, Repo: fullName, Workflow: dashboard.ScheduledWorkflow(p.Run.WorkflowID)}
}

// payloadRepository is a repository as a delivery's body writes it.
type payloadRepository struct {
	FullName string `json:"full_name"`
	Name     string `json:"name"`
	HTMLURL  string `json:"html_url"`
	Owner    struct {
		Login string `json:"login"`
	} `json:"owner"`
}

// readRepository is the repository the body names, all empty unless it names it
// in full. A ping may name none.
//
// A package delivery has none either and names the repository at
// package.repository (modules/structs/package.go).
//
// An Actions run delivery has no repository key of its own: it names the
// repository at run.repository, beside prior_status (Forgejo's ActionPayload,
// modules/structs/hook.go). The run's is read only from a body shaped like
// that, so a body with a repository key, whatever it holds, is never narrowed
// to another one.
func readRepository(body []byte) (owner, name, fullName string) {
	r, ok := readPayloadRepository(body)
	if !ok {
		return "", "", ""
	}

	return r.Owner.Login, r.Name, r.FullName
}

// readInstance is the address of the Forgejo instance the body's repository
// lives on: its page address without the repository's own path. Empty when the
// body names no repository in full or no page address, in which case the
// delivery can't be told from any other instance's.
func readInstance(body []byte) string {
	r, ok := readPayloadRepository(body)
	if !ok || r.HTMLURL == "" {
		return ""
	}
	instance, found := strings.CutSuffix(strings.TrimRight(r.HTMLURL, "/"), "/"+r.FullName)
	if !found {
		return ""
	}

	return instance
}

func readPayloadRepository(body []byte) (payloadRepository, bool) {
	var p struct {
		Repository  json.RawMessage `json:"repository"`
		Forkee      json.RawMessage `json:"forkee"`
		PriorStatus string          `json:"prior_status"`
		Run         json.RawMessage `json:"run"`
		Package     *struct {
			Repository json.RawMessage `json:"repository"`
		} `json:"package"`
	}
	if err := json.Unmarshal(body, &p); err != nil {
		return payloadRepository{}, false
	}
	raw := p.Repository
	// A fork delivery is about the repository that was forked; "repository" is
	// the new fork.
	if p.Forkee != nil {
		raw = p.Forkee
	}
	if raw == nil && p.PriorStatus != "" {
		var run struct {
			Repository json.RawMessage `json:"repository"`
		}
		if err := json.Unmarshal(p.Run, &run); err != nil {
			return payloadRepository{}, false
		}
		raw = run.Repository
	}
	// A package delivery has no repository key either: its package names the
	// repository that holds it.
	// Forgejo writes the missing repository as null, which is as absent.
	if (raw == nil || string(raw) == "null") && p.Package != nil {
		raw = p.Package.Repository
	}
	var r payloadRepository
	if err := json.Unmarshal(raw, &r); err != nil {
		return payloadRepository{}, false
	}
	if r.FullName == "" || r.Name == "" || r.Owner.Login == "" {
		return payloadRepository{}, false
	}

	return r, true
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
