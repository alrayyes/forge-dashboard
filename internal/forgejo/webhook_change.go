package forgejo

import (
	"cmp"
	"encoding/json"
	"slices"
	"strconv"
	"strings"
	"time"

	"github.com/alrayyes/forge-dashboard/internal/dashboard"
	"github.com/alrayyes/forge-dashboard/internal/pulldelivery"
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

// milestoneCountActions are the actions of an issue delivery that move a
// milestone's open or closed count.
var milestoneCountActions = []string{"closed", "demilestoned", "milestoned", "opened", "reopened"}

type webhookRelease struct {
	ID          int64  `json:"id"`
	TagName     string `json:"tag_name"`
	Name        string `json:"name"`
	HTMLURL     string `json:"html_url"`
	Body        string `json:"body"`
	Draft       bool   `json:"draft"`
	Prerelease  bool   `json:"prerelease"`
	PublishedAt string `json:"published_at"`
	Author      *struct {
		Login     string `json:"login"`
		Username  string `json:"username"`
		AvatarURL string `json:"avatar_url"`
	} `json:"author"`
}

// author is who published the release, nil when the delivery names nobody.
func (r *webhookRelease) author() *dashboard.Person {
	if r.Author == nil {
		return nil
	}
	login := cmp.Or(r.Author.Login, r.Author.Username)
	if login == "" {
		return nil
	}

	return &dashboard.Person{Login: login, AvatarURL: r.Author.AvatarURL}
}

// delivery is the release as the releases list keeps it.
func (r *webhookRelease) delivery(action string) *dashboard.ReleaseDelivery {
	if r.TagName == "" {
		return nil
	}
	published, err := time.Parse(time.RFC3339, r.PublishedAt)
	removed := action == "deleted" || r.Draft || err != nil || published.Unix() <= 0

	return &dashboard.ReleaseDelivery{
		Tag: r.TagName, Name: r.Name, URL: r.HTMLURL, PublishedAt: r.PublishedAt, Notes: r.Body, Author: r.author(),
		Gone: removed, ID: r.ID, Prerelease: r.Prerelease, Removed: removed,
	}
}

// webhookBody holds the keys that tell one kind of delivery from another.
type webhookBody struct {
	Action string `json:"action"`
	Ref    string `json:"ref"`
	// RefType and PusherType are set on the delivery of a deleted branch or
	// tag, which has no Before or After (modules/structs/hook.go DeletePayload).
	RefType    string          `json:"ref_type"`
	PusherType string          `json:"pusher_type"`
	Before     string          `json:"before"`
	After      string          `json:"after"`
	Release    *webhookRelease `json:"release"`
	// Package is a package delivery's package.
	Package     *webhookPackage `json:"package"`
	PullRequest *struct {
		Number    int            `json:"number"`
		Merged    *bool          `json:"merged"`
		Title     string         `json:"title"`
		Labels    *webhookLabels `json:"labels"`
		UpdatedAt string         `json:"updated_at"`
	} `json:"pull_request"`
	Issue *struct {
		Number    int            `json:"number"`
		Title     string         `json:"title"`
		Labels    *webhookLabels `json:"labels"`
		UpdatedAt string         `json:"updated_at"`
	} `json:"issue"`
	// Changes names what an edit changed, and holds the old value of each.
	Changes struct {
		Title *struct{} `json:"title"`
	} `json:"changes"`
	// Comment and Review are the keys of a delivery about a comment or a
	// review, which name the pull request or issue they are on.
	Comment, Review json.RawMessage
	// Sender is who caused the delivery, which names the author of a review.
	Sender struct {
		Login string `json:"login"`
	} `json:"sender"`
	Repository struct {
		FullName      string `json:"full_name"`
		DefaultBranch string `json:"default_branch"`
	} `json:"repository"`
	// Forkee is on a fork delivery only: the repository that was forked, while
	// Repository is the new fork.
	Forkee *struct {
		FullName      string `json:"full_name"`
		DefaultBranch string `json:"default_branch"`
		Forks         *int   `json:"forks_count"`
	} `json:"forkee"`
}

// movesRef reports whether the body is a push, which names both ends of the
// move, or a deletion, which names neither.
func (p *webhookBody) movesRef() bool {
	pushed := p.Before != "" && p.After != ""
	deleted := p.RefType != "" && p.PusherType != ""

	return p.Ref != "" && (pushed || deleted)
}

// adoptPackageRepository takes the repository a package delivery names inside
// its package, which has no repository key of its own. A body that has one is
// never narrowed to another repository.
func (p *webhookBody) adoptPackageRepository() {
	if p.Repository.FullName != "" || p.Package == nil || p.Package.Repository == nil {
		return
	}
	p.Repository.FullName = p.Package.Repository.FullName
	p.Repository.DefaultBranch = p.Package.Repository.DefaultBranch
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

// WebhookChange reads what a release, push, deletion, pull request, issue,
// review, comment or fork delivery moved, and reports false for every other
// delivery. A release moves no row here and is only carried, for the releases
// list, which a row's latest release is taken from; a push names the branch that
// moved and where it points. The kind comes from the body's own keys: the
// signature covers the body, not the event header.
func WebhookChange(body []byte) (dashboard.RepoChange, bool) {
	var p webhookBody
	if err := json.Unmarshal(body, &p); err != nil {
		return dashboard.RepoChange{}, false
	}
	p.adoptPackageRepository()
	if p.Repository.FullName == "" {
		return dashboard.RepoChange{}, false
	}
	if p.Forkee != nil {
		return p.fork()
	}
	c := dashboard.RepoChange{Forge: dashboard.ForgeForgejo, Repo: p.Repository.FullName, DefaultBranch: p.Repository.DefaultBranch}
	var kind dashboard.FactKind
	var number int
	switch {
	case p.Release != nil:
		c.Release = p.Release.delivery(p.Action)

		return c, true
	case p.addPackage(&c):
		return c, true
	case p.movesRef():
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
	c.MilestonesStale = p.movesMilestoneCounts()
	c.Facts = append(c.Facts, p.statements(f)...)
	c.ClosedPullRequest = p.closedPull(c, body)

	return c, true
}

// closedPull is the pull request a delivery says just closed, else nil.
func (p *webhookBody) closedPull(c dashboard.RepoChange, body []byte) *dashboard.ClosedPullRequest {
	if p.PullRequest == nil || p.Action != "closed" {
		return nil
	}

	return pulldelivery.Closed(c.Forge, c.Repo, body)
}

// movesMilestoneCounts says whether the delivery is an issue changing state or
// milestone, which moves a milestone's counts. No event says a milestone itself
// changed.
func (p *webhookBody) movesMilestoneCounts() bool {
	return p.Issue != nil && p.PullRequest == nil && p.Comment == nil && p.Review == nil &&
		slices.Contains(milestoneCountActions, p.Action)
}

// fork reads a fork delivery, which moves one count of the forked repository.
// Forgejo sends the count as it read it before adding this fork.
func (p *webhookBody) fork() (dashboard.RepoChange, bool) {
	if p.Forkee.FullName == "" || p.Forkee.Forks == nil {
		return dashboard.RepoChange{}, false
	}

	return dashboard.RepoChange{
		Forge: dashboard.ForgeForgejo, Repo: p.Forkee.FullName, DefaultBranch: p.Forkee.DefaultBranch,
		Counts: &dashboard.RepoCounts{Forks: new(*p.Forkee.Forks + 1)},
	}, true
}

// statements are the compare-only facts a delivery states of the subject f
// names: its new title and its labels, each only when the delivery is about
// them.
func (p *webhookBody) statements(f dashboard.Fact) []dashboard.Fact {
	var out []dashboard.Fact
	for _, statement := range []func(dashboard.Fact) (dashboard.Fact, bool){p.titleFact, p.labelsFact} {
		if s, ok := statement(f); ok {
			out = append(out, s)
		}
	}

	return out
}

// labelsFact is what a label change states of the pull request or issue f
// names: the labels it carries now, and when it was updated. A comment or a
// review names a subject too, but says nothing of its labels.
func (p *webhookBody) labelsFact(f dashboard.Fact) (dashboard.Fact, bool) {
	if !labelsChanged(p.Action) || p.Review != nil || p.Comment != nil {
		return dashboard.Fact{}, false
	}
	f.Kind, f.Labels, f.At = dashboard.FactIssueLabels, "", 0
	labels, updated := (*webhookLabels)(nil), ""
	switch {
	case p.PullRequest != nil:
		f.Kind, labels, updated = dashboard.FactPullRequestLabels, p.PullRequest.Labels, p.PullRequest.UpdatedAt
	case p.Issue != nil:
		labels, updated = p.Issue.Labels, p.Issue.UpdatedAt
	}
	// A clear leaves no label, whatever the body lists: Forgejo builds it from
	// the subject as loaded before the clear, which still carries them.
	if p.Action == "label_cleared" {
		labels = &webhookLabels{}
	}
	at, err := time.Parse(time.RFC3339, updated)
	if err != nil || labels == nil {
		return dashboard.Fact{}, false
	}
	f.Labels, f.At = labels.set(), at.Unix()

	return f, true
}

// labelsChanged is true for the actions that state a subject's labels.
func labelsChanged(action string) bool {
	return action == "label_updated" || action == "label_cleared"
}

// webhookLabels is the labels a pull request or an issue carries, as the
// delivery lists them: objects of which only the name is read.
type webhookLabels []struct {
	Name string `json:"name"`
}

// set is the labels as a fact states them.
func (l webhookLabels) set() string {
	names := make([]string, 0, len(l))
	for _, label := range l {
		names = append(names, label.Name)
	}

	return dashboard.LabelSet(names...)
}

// titleFact is what an edit that changed the title of f's pull request or issue
// states: the new title, and when the subject was updated.
func (p *webhookBody) titleFact(f dashboard.Fact) (dashboard.Fact, bool) {
	if p.Action != "edited" || p.Changes.Title == nil || p.Review != nil || p.Comment != nil {
		return dashboard.Fact{}, false
	}
	f.Kind, f.Title = dashboard.FactIssueTitle, ""
	var updated string
	switch {
	case p.PullRequest != nil:
		f.Kind, f.Title, updated = dashboard.FactPullRequestTitle, p.PullRequest.Title, p.PullRequest.UpdatedAt
	case p.Issue != nil:
		f.Title, updated = p.Issue.Title, p.Issue.UpdatedAt
	}
	at, err := time.Parse(time.RFC3339, updated)
	f.At = at.Unix()

	return f, f.Title != "" && err == nil && !at.IsZero()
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

// commentFact is the comment or review the body names. A comment is named by
// its id; a review has no id or time in a Forgejo delivery, so it carries its
// author, the sender, and its text.
func (p *webhookBody) commentFact() dashboard.CommentFact {
	switch {
	case p.Review != nil:
		var review struct {
			Content string `json:"content"`
		}
		if json.Unmarshal(p.Review, &review) != nil {
			return dashboard.CommentFact{}
		}

		if p.Sender.Login == "" && review.Content == "" {
			return dashboard.CommentFact{}
		}

		return dashboard.CommentFact{Author: p.Sender.Login, Body: review.Content, Kind: dashboard.CommentReview, Write: dashboard.WriteCreated}
	case p.Comment != nil:
		var comment struct {
			ID   int64 `json:"id"`
			User struct {
				Login string `json:"login"`
			} `json:"user"`
			Body      string    `json:"body"`
			CreatedAt time.Time `json:"created_at"`
		}
		if json.Unmarshal(p.Comment, &comment) != nil || comment.ID <= 0 {
			return dashboard.CommentFact{}
		}
		c := dashboard.CommentFact{
			ID: strconv.FormatInt(comment.ID, 10), Author: comment.User.Login, Body: comment.Body, Kind: dashboard.CommentConversation,
		}
		if !comment.CreatedAt.IsZero() {
			c.At = comment.CreatedAt.Unix()
		}
		switch p.Action {
		case "created":
			c.Write = dashboard.WriteCreated
		case "edited":
			c.Write = dashboard.WriteEdited
		case "deleted":
			c.Write = dashboard.WriteDeleted
		}

		return c
	}

	return dashboard.CommentFact{}
}

// state adds to f what the body says of the review or comment being written: a
// review's verdict, which Forgejo gives without a time, and a new comment's
// time. An edit or a deletion states nothing a row holds.
func (p *webhookBody) state(f *dashboard.Fact) {
	f.Comment = p.commentFact()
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
