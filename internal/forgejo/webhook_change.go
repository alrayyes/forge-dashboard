package forgejo

import (
	"encoding/json"
	"slices"
	"strings"
	"time"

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

// webhookBody holds the keys that tell one kind of delivery from another.
type webhookBody struct {
	Action      string    `json:"action"`
	Ref         string    `json:"ref"`
	Before      string    `json:"before"`
	After       string    `json:"after"`
	Release     *struct{} `json:"release"`
	PullRequest *struct {
		Number    int       `json:"number"`
		Merged    *bool     `json:"merged"`
		Title     string    `json:"title"`
		UpdatedAt time.Time `json:"updated_at"`
	} `json:"pull_request"`
	Issue *struct {
		Number    int       `json:"number"`
		Title     string    `json:"title"`
		UpdatedAt time.Time `json:"updated_at"`
	} `json:"issue"`
	// Changes names what an edit changed, and holds the old value of each.
	Changes struct {
		Title *struct{} `json:"title"`
	} `json:"changes"`
	// Comment and Review are the keys of a delivery about a comment or a
	// review, which name the pull request or issue they are on.
	Comment, Review json.RawMessage
	Repository      struct {
		FullName      string `json:"full_name"`
		DefaultBranch string `json:"default_branch"`
	} `json:"repository"`
}

func (p *webhookBody) pullRequestNumber() int {
	if p.PullRequest == nil {
		return 0
	}

	return p.PullRequest.Number
}

func (p *webhookBody) issueNumber() int {
	if p.Issue == nil {
		return 0
	}

	return p.Issue.Number
}

// WebhookChange reads what a release, push, pull request, issue, review or
// comment delivery moved, and reports false for every other delivery. A Forgejo
// row shows no release, so that one moved nothing; a push names the branch that
// moved and where it points. The kind comes from the body's
// own keys: the signature covers the body, not the event header.
func WebhookChange(body []byte) (dashboard.RepoChange, bool) {
	var p webhookBody
	if err := json.Unmarshal(body, &p); err != nil || p.Repository.FullName == "" {
		return dashboard.RepoChange{}, false
	}
	c := dashboard.RepoChange{Forge: dashboard.ForgeForgejo, Repo: p.Repository.FullName, DefaultBranch: p.Repository.DefaultBranch}
	var kind dashboard.FactKind
	var number int
	switch {
	case p.Release != nil:
		return c, true
	case p.Ref != "" && p.Before != "" && p.After != "":
		if branch, ok := strings.CutPrefix(p.Ref, "refs/heads/"); ok {
			c.Facts = append(c.Facts, dashboard.PushFact(dashboard.ForgeForgejo, c.Repo, branch, p.Before, p.After))
		}

		return c, true
	case p.Review != nil:
		kind, number = dashboard.FactReview, p.pullRequestNumber()
	case p.Comment != nil:
		// A comment names its issue, or its pull request.
		kind, number = dashboard.FactComment, max(p.issueNumber(), p.pullRequestNumber())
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
	f := dashboard.Fact{Kind: kind, Forge: c.Forge, Repo: c.Repo, Number: number}
	p.state(&f)
	c.Facts = []dashboard.Fact{f}
	if t, ok := p.titleFact(f); ok {
		c.Facts = append(c.Facts, t)
	}

	return c, true
}

// titleFact is what an edit that changed the title of f's pull request or issue
// states: the new title, and when the subject was updated.
func (p *webhookBody) titleFact(f dashboard.Fact) (dashboard.Fact, bool) {
	if p.Action != "edited" || p.Changes.Title == nil || p.Review != nil || p.Comment != nil {
		return dashboard.Fact{}, false
	}
	f.Kind, f.Title = dashboard.FactIssueTitle, ""
	var updated time.Time
	switch {
	case p.PullRequest != nil:
		f.Kind, f.Title, updated = dashboard.FactPullRequestTitle, p.PullRequest.Title, p.PullRequest.UpdatedAt
	case p.Issue != nil:
		f.Title, updated = p.Issue.Title, p.Issue.UpdatedAt
	}
	f.At = updated.Unix()

	return f, f.Title != "" && !updated.IsZero()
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

// state adds to f what the body says of the review or comment being written: a
// review's verdict, which Forgejo gives without a time, and a new comment's
// time. An edit or a deletion states nothing a row holds.
func (p *webhookBody) state(f *dashboard.Fact) {
	switch {
	case p.Review != nil:
		var review struct {
			Type string `json:"type"`
		}
		if json.Unmarshal(p.Review, &review) != nil {
			return
		}
		switch review.Type {
		case "pull_request_review_approved":
			f.Verdict = dashboard.VerdictApproved
		case "pull_request_review_rejected":
			f.Verdict = dashboard.VerdictChangesRequested
		}
	case p.Comment != nil && p.Action == "created":
		var comment struct {
			CreatedAt time.Time `json:"created_at"`
		}
		if json.Unmarshal(p.Comment, &comment) == nil && !comment.CreatedAt.IsZero() {
			f.At = comment.CreatedAt.Unix()
		}
	}
}
