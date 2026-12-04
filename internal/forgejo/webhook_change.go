package forgejo

import (
	"encoding/json"

	"github.com/alrayyes/forge-dashboard/internal/dashboard"
)

// WebhookChange reads what a release, review or comment delivery moved, and
// reports false for every other delivery. A Forgejo row shows no release, so it
// moved nothing. A review names its pull request, and a comment its issue or
// pull request. The kind comes from the body's own keys: the signature covers
// the body, not the event header.
func WebhookChange(body []byte) (dashboard.RepoChange, bool) {
	var p struct {
		Release     *struct{} `json:"release"`
		Review      *struct{} `json:"review"`
		Comment     *struct{} `json:"comment"`
		Issue       *number   `json:"issue"`
		PullRequest *number   `json:"pull_request"`
		Repository  struct {
			FullName      string `json:"full_name"`
			DefaultBranch string `json:"default_branch"`
		} `json:"repository"`
	}
	if err := json.Unmarshal(body, &p); err != nil || p.Repository.FullName == "" {
		return dashboard.RepoChange{}, false
	}
	c := dashboard.RepoChange{Forge: dashboard.ForgeForgejo, Repo: p.Repository.FullName, DefaultBranch: p.Repository.DefaultBranch}
	fact := dashboard.Fact{Forge: c.Forge, Repo: c.Repo}
	switch {
	case p.Release != nil:
	case p.Review != nil && p.PullRequest.number() > 0:
		fact.Kind, fact.Number = dashboard.FactReview, p.PullRequest.number()
	case p.Comment != nil && max(p.Issue.number(), p.PullRequest.number()) > 0:
		fact.Kind, fact.Number = dashboard.FactComment, max(p.Issue.number(), p.PullRequest.number())
	default:
		return dashboard.RepoChange{}, false
	}
	if fact.Kind != "" {
		c.Facts = []dashboard.Fact{fact}
	}

	return c, true
}

// number is an issue or pull request as a body names it.
type number struct {
	Number int `json:"number"`
}

func (n *number) number() int {
	if n == nil {
		return 0
	}

	return n.Number
}
