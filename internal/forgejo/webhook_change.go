package forgejo

import (
	"encoding/json"
	"strings"

	"github.com/alrayyes/forge-dashboard/internal/dashboard"
)

// WebhookChange reads what a release or push delivery moved, and reports false
// for every other delivery. A Forgejo row shows no release, so that moves
// nothing; a push names the branch that moved and where it points. The kind
// comes from the body's own keys: the signature covers the body, not the event
// header.
func WebhookChange(body []byte) (dashboard.RepoChange, bool) {
	var p struct {
		Ref        string    `json:"ref"`
		Before     string    `json:"before"`
		After      string    `json:"after"`
		Release    *struct{} `json:"release"`
		Repository struct {
			FullName      string `json:"full_name"`
			DefaultBranch string `json:"default_branch"`
		} `json:"repository"`
	}
	if err := json.Unmarshal(body, &p); err != nil || p.Repository.FullName == "" {
		return dashboard.RepoChange{}, false
	}
	c := dashboard.RepoChange{Forge: dashboard.ForgeForgejo, Repo: p.Repository.FullName, DefaultBranch: p.Repository.DefaultBranch}
	switch {
	case p.Release != nil:
	case p.Ref != "" && p.Before != "" && p.After != "":
		if branch, ok := strings.CutPrefix(p.Ref, "refs/heads/"); ok {
			c.Facts = append(c.Facts, dashboard.PushFact(dashboard.ForgeForgejo, c.Repo, branch, p.Before, p.After))
		}
	default:
		return dashboard.RepoChange{}, false
	}

	return c, true
}
