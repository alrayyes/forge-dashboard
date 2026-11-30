package forgejo

import (
	"encoding/json"
	"net/http"

	"github.com/alrayyes/forge-dashboard/internal/dashboard"
)

// ReadDelivery reads a verified delivery's headers and body. What happened comes
// from the body's own keys: the signature covers the body, not the headers.
// Forgejo has no app installations.
func ReadDelivery(h http.Header, body []byte) dashboard.Delivery {
	id, event := WebhookDelivery(h)
	d := dashboard.Delivery{ID: id, Event: event, Action: readAction(body), Class: dashboard.EventClassOther}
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

// payloadRepository is a repository as a delivery's body writes it.
type payloadRepository struct {
	FullName string `json:"full_name"`
	Name     string `json:"name"`
	Owner    struct {
		Login string `json:"login"`
	} `json:"owner"`
}

// readRepository is the repository the body names, all empty unless it names it
// in full. A ping may name none.
//
// An Actions run delivery has no repository key of its own: it names the
// repository at run.repository, beside prior_status (Forgejo's ActionPayload,
// modules/structs/hook.go). The run's is read only from a body shaped like
// that, so a body with a repository key, whatever it holds, is never narrowed
// to another one.
func readRepository(body []byte) (owner, name, fullName string) {
	var p struct {
		Repository  json.RawMessage `json:"repository"`
		PriorStatus string          `json:"prior_status"`
		Run         json.RawMessage `json:"run"`
	}
	if err := json.Unmarshal(body, &p); err != nil {
		return "", "", ""
	}
	raw := p.Repository
	if raw == nil && p.PriorStatus != "" {
		var run struct {
			Repository json.RawMessage `json:"repository"`
		}
		if err := json.Unmarshal(p.Run, &run); err != nil {
			return "", "", ""
		}
		raw = run.Repository
	}
	var r payloadRepository
	if err := json.Unmarshal(raw, &r); err != nil {
		return "", "", ""
	}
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
