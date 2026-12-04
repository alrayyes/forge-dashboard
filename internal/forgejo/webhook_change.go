package forgejo

import (
	"encoding/json"
	"slices"
	"strings"

	"github.com/alrayyes/forge-dashboard/internal/dashboard"
)

// pullRequestActions are the actions of a pull request delivery that change the
// row without ending or restoring it, across the event types Forgejo sends one
// under (modules/structs/hook.go).
var pullRequestActions = []string{
	"assigned", "demilestoned", "edited", "label_cleared", "label_updated", "milestoned", "opened",
	"review_request_removed", "review_requested", "synchronized", "unassigned",
}

// issueActions are those of an issue delivery.
var issueActions = []string{
	"assigned", "demilestoned", "edited", "label_cleared", "label_updated", "milestoned", "opened", "unassigned",
}

// WebhookChange reads what a release, push, pull request or issue delivery
// moved, and reports false for every other delivery. A Forgejo row shows no
// release, so that one moved nothing; a push names the branch that moved and
// where it points. The kind comes from the body's own keys: the
// signature covers the body, not the event header.
func WebhookChange(body []byte) (dashboard.RepoChange, bool) {
	var p struct {
		Action      string    `json:"action"`
		Ref         string    `json:"ref"`
		Before      string    `json:"before"`
		After       string    `json:"after"`
		Release     *struct{} `json:"release"`
		PullRequest *struct {
			Number int   `json:"number"`
			Merged *bool `json:"merged"`
		} `json:"pull_request"`
		Issue *struct {
			Number int `json:"number"`
		} `json:"issue"`
		// Comment and Review are the keys of a delivery about a comment or a
		// review, which may name the same pull request or issue.
		Comment, Review json.RawMessage
		Repository      struct {
			FullName      string `json:"full_name"`
			DefaultBranch string `json:"default_branch"`
		} `json:"repository"`
	}
	if err := json.Unmarshal(body, &p); err != nil || p.Repository.FullName == "" {
		return dashboard.RepoChange{}, false
	}
	c := dashboard.RepoChange{Forge: dashboard.ForgeForgejo, Repo: p.Repository.FullName, DefaultBranch: p.Repository.DefaultBranch}
	var kind dashboard.FactKind
	var number int
	switch {
	case p.Release != nil:
		return c, true
	case p.Comment != nil || p.Review != nil:
		return dashboard.RepoChange{}, false
	case p.Ref != "" && p.Before != "" && p.After != "":
		if branch, ok := strings.CutPrefix(p.Ref, "refs/heads/"); ok {
			c.Facts = append(c.Facts, dashboard.PushFact(dashboard.ForgeForgejo, c.Repo, branch, p.Before, p.After))
		}

		return c, true
	case p.PullRequest != nil:
		number = p.PullRequest.Number
		kind = pullRequestKind(p.Action, p.PullRequest.Merged)
	case p.Issue != nil:
		number = p.Issue.Number
		kind = issueKind(p.Action)
	}
	if kind == "" || number <= 0 {
		return dashboard.RepoChange{}, false
	}
	c.Facts = []dashboard.Fact{{Kind: kind, Forge: c.Forge, Repo: c.Repo, Number: number}}

	return c, true
}

// pullRequestKind is what an action did to a pull request, empty for one nothing
// declares. A closed pull request is reported merged unless the body says it was
// not, since a merge moves more rows than a close.
func pullRequestKind(action string, merged *bool) dashboard.FactKind {
	switch {
	case action == "closed" && merged != nil && !*merged:
		return dashboard.FactPullRequestClosed
	case action == "closed":
		return dashboard.FactPullRequestMerged
	case action == "reopened":
		return dashboard.FactPullRequestReopened
	case slices.Contains(pullRequestActions, action):
		return dashboard.FactPullRequestChanged
	}

	return ""
}

func issueKind(action string) dashboard.FactKind {
	switch {
	case action == "closed":
		return dashboard.FactIssueClosed
	case action == "reopened":
		return dashboard.FactIssueReopened
	case slices.Contains(issueActions, action):
		return dashboard.FactIssueChanged
	}

	return ""
}
