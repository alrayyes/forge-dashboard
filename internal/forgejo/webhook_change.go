package forgejo

import (
	"encoding/json"

	"github.com/alrayyes/forge-dashboard/internal/dashboard"
)

// WebhookChange reads what a release delivery moved, and reports false for
// every other delivery. A Forgejo row shows no release, so it moved nothing.
// The kind comes from the body's own keys: the signature covers the body, not
// the event header.
func WebhookChange(body []byte) (dashboard.RepoChange, bool) {
	var p struct {
		Release    *struct{} `json:"release"`
		Repository struct {
			FullName      string `json:"full_name"`
			DefaultBranch string `json:"default_branch"`
		} `json:"repository"`
	}
	if err := json.Unmarshal(body, &p); err != nil || p.Release == nil || p.Repository.FullName == "" {
		return dashboard.RepoChange{}, false
	}

	return dashboard.RepoChange{Forge: dashboard.ForgeForgejo, Repo: p.Repository.FullName, DefaultBranch: p.Repository.DefaultBranch}, true
}
