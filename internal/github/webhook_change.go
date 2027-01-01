package github

import (
	"encoding/json"
	"maps"
	"slices"
	"strconv"
	"strings"
	"time"

	"github.com/alrayyes/forge-dashboard/internal/dashboard"
	"github.com/alrayyes/forge-dashboard/internal/pulldelivery"
)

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
		AvatarURL string `json:"avatar_url"`
	} `json:"author"`
}

// author is who published the release, nil when the delivery names nobody.
func (r *webhookRelease) author() *dashboard.Person {
	if r.Author == nil || r.Author.Login == "" {
		return nil
	}

	return &dashboard.Person{Login: r.Author.Login, AvatarURL: r.Author.AvatarURL}
}

// webhookMilestone is the milestone a milestone delivery names. Its issue counts
// include pull requests, so they have no field here.
type webhookMilestone struct {
	Number      int    `json:"number"`
	Title       string `json:"title"`
	Description string `json:"description"`
	State       string `json:"state"`
	DueOn       string `json:"due_on"`
	HTMLURL     string `json:"html_url"`
	UpdatedAt   string `json:"updated_at"`
}

type webhookRun struct {
	Status         string `json:"status"`
	Conclusion     string `json:"conclusion"`
	HeadSHA        string `json:"head_sha"`
	HeadBranch     string `json:"head_branch"`
	HeadRepository struct {
		FullName string `json:"full_name"`
	} `json:"head_repository"`
}

type webhookRuleset struct {
	ID          int64  `json:"id"`
	Target      string `json:"target"`
	Enforcement string `json:"enforcement"`
	UpdatedAt   string `json:"updated_at"`
	Conditions  struct {
		RefName struct {
			Include []string `json:"include"`
			Exclude []string `json:"exclude"`
		} `json:"ref_name"`
	} `json:"conditions"`
	Rules []struct {
		Type       string `json:"type"`
		Parameters struct {
			Strict bool `json:"strict_required_status_checks_policy"`
		} `json:"parameters"`
	} `json:"rules"`
}

// webhookBody holds the keys that tell one kind of delivery from another.
type webhookBody struct {
	Action     string `json:"action"`
	Ref        string `json:"ref"`
	Before     string `json:"before"`
	After      string `json:"after"`
	Repository struct {
		FullName      string `json:"full_name"`
		DefaultBranch string `json:"default_branch"`
		Visibility    string `json:"visibility"`
		UpdatedAt     string `json:"updated_at"`
		Stars         *int   `json:"stargazers_count"`
		Forks         *int   `json:"forks_count"`
	} `json:"repository"`
	// StarredAt is on a star delivery only, null when the star was removed, and
	// Forkee on a fork one only.
	StarredAt json.RawMessage `json:"starred_at"`
	Forkee    json.RawMessage `json:"forkee"`
	Release   *webhookRelease `json:"release"`
	Alert     *struct {
		Number        int             `json:"number"`
		UpdatedAt     string          `json:"updated_at"`
		Advisory      json.RawMessage `json:"security_advisory"`
		Vulnerability json.RawMessage `json:"security_vulnerability"`
		// SecretType marks a secret scanning alert. The secret itself is in no
		// delivery and has no field here.
		SecretType string `json:"secret_type"`
		// Rule marks a code scanning alert. It has no fields: the rule, the
		// code and the message of the finding are never kept.
		Rule *struct{} `json:"rule"`
	} `json:"alert"`
	Rule *struct {
		Name        string `json:"name"`
		UpdatedAt   string `json:"updated_at"`
		Enforcement string `json:"required_status_checks_enforcement_level"`
		Strict      *bool  `json:"strict_required_status_checks_policy"`
	} `json:"rule"`
	Ruleset *webhookRuleset `json:"repository_ruleset"`
	// Advisory marks a repository security advisory delivery. It has no fields,
	// so the decoder drops the report and nothing of it is kept.
	Advisory *struct{} `json:"repository_advisory"`
	// Key is a deploy key delivery's key and Member a collaborator one's. The
	// key's material and fingerprint have no field, so the decoder drops them.
	Key *struct {
		ID        int64  `json:"id"`
		Title     string `json:"title"`
		ReadOnly  bool   `json:"read_only"`
		CreatedAt string `json:"created_at"`
	} `json:"key"`
	Member *struct {
		Login string `json:"login"`
	} `json:"member"`
	// Package is a package delivery's package.
	Package *webhookPackage `json:"package"`
	// Milestone is a milestone delivery's milestone.
	Milestone *webhookMilestone `json:"milestone"`

	// DeploymentStatus is a deployment status delivery's status. Its log link,
	// description and the rest have no field, so the decoder drops them.
	DeploymentStatus *struct {
		State string `json:"state"`
	} `json:"deployment_status"`

	WorkflowRun *webhookRun `json:"workflow_run"`
	// Reason is why a dequeued delivery's pull request left its merge queue, and
	// Sender who caused the delivery.
	Reason string `json:"reason"`
	Sender struct {
		Login string `json:"login"`
	} `json:"sender"`
	PullRequest *struct {
		Head struct {
			SHA string `json:"sha"`
		} `json:"head"`
		Number    int            `json:"number"`
		Merged    *bool          `json:"merged"`
		Title     string         `json:"title"`
		Body      string         `json:"body"`
		Labels    *webhookLabels `json:"labels"`
		CreatedAt string         `json:"created_at"`
		UpdatedAt string         `json:"updated_at"`
	} `json:"pull_request"`
	Issue *struct {
		Number    int            `json:"number"`
		Title     string         `json:"title"`
		Body      string         `json:"body"`
		State     string         `json:"state"`
		Labels    *webhookLabels `json:"labels"`
		CreatedAt string         `json:"created_at"`
		UpdatedAt string         `json:"updated_at"`
	} `json:"issue"`
	// Changes names what an edit changed, and holds the old value of each.
	Changes struct {
		Title *struct{} `json:"title"`
	} `json:"changes"`
	// Comment, Review and Thread are the keys of a delivery about a comment, a
	// review or a thread, which may name the same pull request or issue.
	Comment, Review, Thread json.RawMessage
}

// WebhookChange reads what a push, release, Dependabot alert, branch rule,
// workflow run, pull request, issue, repository, star or fork delivery moved.
// It reports false for every other delivery. The kind comes from the body's own
// keys: the signature covers the body, not the event header.
func WebhookChange(body []byte) (dashboard.RepoChange, bool) {
	var p webhookBody
	if err := json.Unmarshal(body, &p); err != nil || p.Repository.FullName == "" {
		return dashboard.RepoChange{}, false
	}
	c := dashboard.RepoChange{Forge: dashboard.ForgeGitHub, Repo: p.Repository.FullName, DefaultBranch: p.Repository.DefaultBranch}
	switch {
	case p.addRunOrDeployment(&c):
	case p.Release != nil:
		p.Release.addTo(&c, p.Action)
	case p.addAnyAlert(&c):
	case p.Advisory != nil:
		addFact(&c, dashboard.FactVulnerabilityReport, "", "")
	case p.Rule != nil:
		p.addRule(&c)
	case p.Ruleset != nil:
		p.Ruleset.addTo(&c, p.Action, p.Repository.DefaultBranch)
	case p.Ref != "" && p.Before != "" && p.After != "":
		p.addPush(&c)
	// Access events are told apart by their body keys: the signature covers
	// the body, not the X-GitHub-Event header, so the header can't be trusted.
	case p.addAccess(&c), p.addPackage(&c), p.addMilestone(&c):
	case p.addItem(&c, body):
	case p.addRepositoryChange(&c, body), p.addCounts(&c):
	default:
		return dashboard.RepoChange{}, false
	}

	return c, true
}

// addRunOrDeployment records a workflow run or a deployment status, and reports
// whether the delivery was one. A deployment status names the run that made the
// deployment too, so it is told apart first.
func (p *webhookBody) addRunOrDeployment(c *dashboard.RepoChange) bool {
	switch {
	case p.DeploymentStatus != nil:
		p.addDeployment(c)
	case p.WorkflowRun != nil:
		p.WorkflowRun.addTo(c)
	default:
		return false
	}

	return true
}

// addDeployment records a deployment that moved. Every state counts: one that
// is queued, pending, waiting or running is what its environment's row shows. A
// burst of them is coalesced into one read by the refresh they ask for.
func (p *webhookBody) addDeployment(c *dashboard.RepoChange) {
	addFact(c, dashboard.FactDeployment, "", "")
}

// addMilestone carries a milestone delivery's milestone, for the milestones
// list to keep. It states no fact: the repository is still read, as the
// declared handling says, but no row is named. A delivery that names a
// repository's issue is an issue delivery, whatever else it holds.
func (p *webhookBody) addMilestone(c *dashboard.RepoChange) bool {
	if p.Milestone == nil || p.Milestone.Number <= 0 || p.Issue != nil || p.PullRequest != nil {
		return false
	}
	m := p.Milestone
	var due string
	if t, err := time.Parse(time.RFC3339, m.DueOn); err == nil {
		due = t.UTC().Format(time.DateOnly)
	}
	c.Milestone = &dashboard.MilestoneDelivery{
		Number: m.Number, Title: m.Title, Description: m.Description, State: dashboard.MilestoneState(m.State),
		DueOn: due, URL: m.HTMLURL, UpdatedAt: m.UpdatedAt, Removed: p.Action == "deleted",
	}

	return true
}

// addCounts records the counts a star or fork delivery states, and reports
// whether the delivery was one of those and stated any.
func (p *webhookBody) addCounts(c *dashboard.RepoChange) bool {
	if (p.StarredAt == nil && p.Forkee == nil) || (p.Repository.Stars == nil && p.Repository.Forks == nil) {
		return false
	}
	c.Counts = &dashboard.RepoCounts{Stars: p.Repository.Stars, Forks: p.Repository.Forks}

	return true
}

// addAnyAlert records a Dependabot or secret scanning alert, and reports
// false where the delivery carries neither.
func (p *webhookBody) addAnyAlert(c *dashboard.RepoChange) bool {
	switch {
	case p.Alert == nil:
		return false
	case p.Alert.Advisory != nil || p.Alert.Vulnerability != nil:
		p.addAlert(c)
	case p.Alert.SecretType != "":
		p.addSecretAlert(c)
	case p.Alert.Rule != nil:
		p.addCodeScanningAlert(c)
	default:
		return false
	}

	return true
}

// addCodeScanningAlert records a code scanning alert. Only one raised on the
// default branch, or naming no ref, is opened: the board lists no other.
func (p *webhookBody) addCodeScanningAlert(c *dashboard.RepoChange) {
	addFact(c, dashboard.FactCodeScanningAlert, "", "")
	if p.Action == "created" && (p.Ref == "" || p.Ref == "refs/heads/"+c.DefaultBranch) {
		c.Opened = &dashboard.OpenedAlert{Kind: dashboard.SecurityAlertCodeScanning, Number: p.Alert.Number}
	}
}

// addPush records a push to a branch, and nothing for one to a tag.
func (p *webhookBody) addPush(c *dashboard.RepoChange) {
	if branch, ok := strings.CutPrefix(p.Ref, "refs/heads/"); ok {
		c.Facts = append(c.Facts, dashboard.PushFact(dashboard.ForgeGitHub, c.Repo, branch, p.Before, p.After))
	}
}

func addFact(c *dashboard.RepoChange, kind dashboard.FactKind, branch, commit string) {
	c.Facts = append(c.Facts, dashboard.Fact{Kind: kind, Forge: c.Forge, Repo: c.Repo, Branch: branch, Commit: commit})
}

// addTo records what a workflow run says that check runs don't. They report a
// run that is going or has passed; a run held for approval, or one that never
// started, has none.
func (run *webhookRun) addTo(c *dashboard.RepoChange) {
	if run.Status == "in_progress" || run.Conclusion == "success" {
		return
	}
	addFact(c, dashboard.FactCheck, "", run.HeadSHA)
	if run.HeadRepository.FullName != c.Repo {
		c.Unfiltered = true

		return
	}
	addFact(c, dashboard.FactPush, run.HeadBranch, "")
}

// addTo records a release, naming the tag of one that is never listed as the
// latest. A release just published as a full one also states its tag and when,
// for a later read to be set against. A full one that was deleted states the
// same, as a removal, for a read to be set against the other way round.
func (r *webhookRelease) addTo(c *dashboard.RepoChange, action string) {
	r.carryTo(c, action)
	if at := unixOf(r.PublishedAt); action == "deleted" && !r.Draft && !r.Prerelease && r.TagName != "" && at != 0 {
		// A deletion has no time of its own, so the release's publish time is the
		// one stated: it tells this release from a later one with the same tag.
		addFact(c, dashboard.FactReleaseRemoved, "", "")
		last := &c.Facts[len(c.Facts)-1]
		last.Tag, last.At = r.TagName, at

		return
	}
	addFact(c, dashboard.FactRelease, "", "")
	if (action == "published" || action == "released") && !r.Draft && !r.Prerelease {
		last := &c.Facts[len(c.Facts)-1]
		last.Tag, last.At, last.URL = r.TagName, unixOf(r.PublishedAt), r.HTMLURL
	}
	if r.Draft || r.Prerelease {
		c.UnlistedTag = r.TagName
	}
}

// carryTo hands over the release as the dialog shows it, so it opens with no
// forge read. A release a delivery leaves unpublished (deleted, unpublished, a
// draft, or one with no readable publish time) is carried as gone, so a copy held before is not served.
func (r *webhookRelease) carryTo(c *dashboard.RepoChange, action string) {
	if r.TagName == "" {
		return
	}
	removed := action == "deleted" || action == "unpublished" || r.Draft || unixOf(r.PublishedAt) == 0
	c.Release = &dashboard.ReleaseDelivery{
		Tag: r.TagName, Name: r.Name, URL: r.HTMLURL, PublishedAt: r.PublishedAt, Notes: r.Body, Author: r.author(),
		Gone: removed,
		ID:   r.ID, Prerelease: r.Prerelease, Removed: removed,
	}
}

// addAlert records a Dependabot alert, whose assignees show nowhere. It names
// the alert and when it changed, and for one just opened how serious it is.
func (p *webhookBody) addAlert(c *dashboard.RepoChange) {
	if p.Action == "assignees_changed" {
		return
	}
	addFact(c, dashboard.FactAdvisory, "", "")
	last := &c.Facts[len(c.Facts)-1]
	last.Number, last.At = p.Alert.Number, unixOf(p.Alert.UpdatedAt)
	switch p.Action {
	case "created", "reopened", "auto_reopened", "reintroduced":
		var a struct {
			Severity string `json:"severity"`
		}
		_ = json.Unmarshal(p.Alert.Advisory, &a)
		last.Severity = alertSeverity(a.Severity)
	}
}

// addSecretAlert records a secret scanning alert, whose assignees show
// nowhere.
func (p *webhookBody) addSecretAlert(c *dashboard.RepoChange) {
	if p.Action == "assigned" || p.Action == "unassigned" {
		return
	}
	addFact(c, dashboard.FactSecretAlert, "", "")
	c.Facts[len(c.Facts)-1].Number = p.Alert.Number
	if p.Action == "created" {
		c.Opened = &dashboard.OpenedAlert{Kind: dashboard.SecurityAlertSecret, Number: p.Alert.Number}
	}
}

// alertSeverity is the dashboard's word for one of GitHub's, empty for any
// other.
func alertSeverity(s string) dashboard.AdvisorySeverity {
	switch s {
	case "low":
		return dashboard.SeverityLow
	case "moderate", "medium":
		return dashboard.SeverityMedium
	case "high":
		return dashboard.SeverityHigh
	case "critical":
		return dashboard.SeverityCritical
	default:
		return ""
	}
}

// addRule records a protection rule. An edited one may have covered other
// branches before and the delivery doesn't say which, so it names none.
func (p *webhookBody) addRule(c *dashboard.RepoChange) {
	name := p.Rule.Name
	if p.Action == "edited" {
		name = ""
	}
	addFact(c, dashboard.FactBranchRule, name, "")
	last := &c.Facts[len(c.Facts)-1]
	last.Rule, last.At = p.Rule.Name, unixOf(p.Rule.UpdatedAt)
	// A deleted rule asks for nothing, whatever it held.
	if p.Action != "deleted" && (p.Rule.Enforcement == "non_admins" || p.Rule.Enforcement == "everyone") && p.Rule.Strict != nil {
		last.UpToDate = dashboard.UpToDateNotRequired
		if *p.Rule.Strict {
			last.UpToDate = dashboard.UpToDateRequired
		}
	}
}

// milestoneCountActions are the actions of an issues delivery that move a
// milestone's open or closed count.
var milestoneCountActions = []string{"closed", "deleted", "demilestoned", "milestoned", "opened", "reopened", "transferred"}

// pullRequestActions are the actions of a pull_request delivery that change the
// row without ending or restoring it.
var pullRequestActions = []string{
	"assigned", "auto_merge_disabled", "auto_merge_enabled", "converted_to_draft", "demilestoned", "dequeued", "edited",
	"enqueued", "labeled", "locked", "milestoned", "opened", "ready_for_review", "review_request_removed",
	"review_requested", "stacked", "synchronize", "unassigned", "unlabeled", "unlocked",
}

// issueActions are the actions of an issues delivery that change the row
// without ending or restoring it.
var issueActions = []string{
	"assigned", "demilestoned", "edited", "field_added", "field_removed", "labeled", "locked", "milestoned", "opened",
	"pinned", "status_changed", "typed", "unassigned", "unlabeled", "unlocked", "unpinned", "untyped",
}

// addItem records a change to a pull request or an issue, and reports whether
// the delivery was one. A delivery about a comment, a review or a thread names
// the same subject but is not a change to it: it is a review or a comment on it
// (addConversation). A
// closed pull request is reported merged unless the body says it was not, since
// a merge moves more rows than a close. A deleted or transferred issue leaves
// the repository as a closed one does.
func (p *webhookBody) addItem(c *dashboard.RepoChange, body []byte) bool {
	if p.Comment != nil || p.Review != nil || p.Thread != nil {
		return p.addConversation(c)
	}
	var kind dashboard.FactKind
	var number int
	var s subjectStates
	switch {
	case p.PullRequest != nil && p.PullRequest.Number > 0:
		number, kind = p.PullRequest.Number, pullRequestKind(p.Action, p.PullRequest.Merged)
		s = subjectStates{
			titled: dashboard.FactPullRequestTitle, title: p.PullRequest.Title,
			labelled: dashboard.FactPullRequestLabels, labels: p.PullRequest.Labels, updated: p.PullRequest.UpdatedAt,
		}
	case p.Issue != nil && p.Issue.Number > 0:
		number, kind = p.Issue.Number, issueKind(p.Action)
		s = subjectStates{
			titled: dashboard.FactIssueTitle, title: p.Issue.Title,
			labelled: dashboard.FactIssueLabels, labels: p.Issue.Labels, updated: p.Issue.UpdatedAt,
		}
	}
	if kind == "" {
		return false
	}
	addNumbered(c, kind, number)
	// An issue changing state or milestone moves a milestone's counts, which the
	// delivery doesn't state.
	c.MilestonesStale = p.Issue != nil && p.PullRequest == nil && slices.Contains(milestoneCountActions, p.Action)
	p.addStates(c, number, s)
	p.carryItem(c)
	p.addQueueMove(c)
	if p.PullRequest != nil && p.Action == "closed" {
		c.ClosedPullRequest = pulldelivery.Closed(c.Forge, c.Repo, body)
	}

	return true
}

// carryItem hands over the description the delivery states, so the dialog opens
// with no forge read. Comments, reactions and references are not in the event.
// A deleted or transferred issue is carried as gone, so a copy held before is
// not served.
func (p *webhookBody) carryItem(c *dashboard.RepoChange) {
	switch {
	case p.PullRequest != nil:
		c.Item = &dashboard.ItemDelivery{
			Row: dashboard.ItemPullRequest, Number: p.PullRequest.Number, Body: p.PullRequest.Body,
			At: unixOf(p.PullRequest.UpdatedAt), Created: unixOf(p.PullRequest.CreatedAt),
		}
	case p.Issue != nil:
		c.Item = &dashboard.ItemDelivery{
			Row: dashboard.ItemIssueRow, Number: p.Issue.Number, Body: p.Issue.Body,
			State: dashboard.IssueState(p.Issue.State), At: unixOf(p.Issue.UpdatedAt), Created: unixOf(p.Issue.CreatedAt),
			Gone: p.Action == "deleted" || p.Action == "transferred",
		}
	}
}

// subjectStates is what a delivery of a pull request or an issue says the
// subject is titled and labelled, and when it was updated.
type subjectStates struct {
	titled, labelled dashboard.FactKind
	title, updated   string
	labels           *webhookLabels
}

// addStates adds the compare-only facts an edit or a label change states of the
// subject, each with the time the subject was updated.
func (p *webhookBody) addStates(c *dashboard.RepoChange, number int, s subjectStates) {
	at := unixOf(s.updated)
	// An edit that changed the title states the new one, and when.
	if p.Action == "edited" && p.Changes.Title != nil && s.title != "" && at != 0 {
		addNumbered(c, s.titled, number)
		last := &c.Facts[len(c.Facts)-1]
		last.Title, last.At = s.title, at
	}
	// A label added or removed states the subject's labels now, and when.
	if (p.Action == "labeled" || p.Action == "unlabeled") && s.labels != nil && at != 0 {
		addNumbered(c, s.labelled, number)
		last := &c.Facts[len(c.Facts)-1]
		last.Labels, last.LabelColours, last.At = s.labels.set(), s.labels.colours(), at
	}
}

// webhookLabels is the labels a pull request or an issue carries, as the
// delivery lists them: objects of which only the name and colour are read.
type webhookLabels []struct {
	Name  string `json:"name"`
	Color string `json:"color"`
}

// colours is the colour of each label, as a fact states them.
func (l webhookLabels) colours() string {
	labels := make([]dashboard.Label, 0, len(l))
	for _, label := range l {
		labels = append(labels, dashboard.Label{Name: label.Name, Color: label.Color})
	}

	return dashboard.LabelColours(labels...)
}

// set is the labels as a fact states them.
func (l webhookLabels) set() string {
	names := make([]string, 0, len(l))
	for _, label := range l {
		names = append(names, label.Name)
	}

	return dashboard.LabelSet(names...)
}

// addConversation records a review, a review thread or a comment on a pull
// request as a review, and a comment on an issue, or on a pull request through
// its issue, as a comment. It reports false for one that names no number: that
// is fetched as before.
func (p *webhookBody) addConversation(c *dashboard.RepoChange) bool {
	var kind dashboard.FactKind
	var number int
	switch {
	case p.PullRequest != nil && p.PullRequest.Number > 0:
		kind, number = dashboard.FactReview, p.PullRequest.Number
	case p.Issue != nil && p.Issue.Number > 0 && p.Comment != nil:
		kind, number = dashboard.FactComment, p.Issue.Number
	default:
		return false
	}
	f := dashboard.Fact{Kind: kind, Forge: c.Forge, Repo: c.Repo, Number: number}
	p.state(&f)
	c.Facts = append(c.Facts, f)

	return true
}

// state adds to f what the body says of the review or comment being written:
// a submitted review's verdict and time, a new comment's time, and whether a
// thread was resolved or opened again. An edit, a deletion or a dismissal
// states nothing a row holds.
func (p *webhookBody) state(f *dashboard.Fact) {
	var review struct {
		State       string `json:"state"`
		SubmittedAt string `json:"submitted_at"`
	}
	var comment struct {
		CreatedAt string `json:"created_at"`
	}
	f.Comment = p.commentFact()
	switch {
	case p.Thread != nil && p.Action == "resolved":
		f.Thread = dashboard.ThreadResolved
	case p.Thread != nil && p.Action == "unresolved":
		f.Thread = dashboard.ThreadUnresolved
	case p.Review != nil && p.Action == "submitted":
		if json.Unmarshal(p.Review, &review) != nil {
			return
		}
		switch strings.ToLower(review.State) {
		case "approved":
			f.Verdict = dashboard.VerdictApproved
		case "changes_requested":
			f.Verdict = dashboard.VerdictChangesRequested
		default:
			return
		}
		f.At = unixOf(review.SubmittedAt)
	case p.Comment != nil && p.Action == "created":
		if json.Unmarshal(p.Comment, &comment) == nil {
			f.At = unixOf(comment.CreatedAt)
		}
	}
}

// commentFact is the comment or review the body names, or the zero value when
// it names none with an id.
func (p *webhookBody) commentFact() dashboard.CommentFact {
	var raw json.RawMessage
	var kind dashboard.CommentKind
	var written string
	switch {
	case p.Review != nil:
		raw, kind, written = p.Review, dashboard.CommentReview, "submitted_at"
	case p.Comment != nil && p.PullRequest != nil:
		raw, kind, written = p.Comment, dashboard.CommentOnCode, "created_at"
	case p.Comment != nil:
		raw, kind, written = p.Comment, dashboard.CommentConversation, "created_at"
	default:
		return dashboard.CommentFact{}
	}
	var body struct {
		ID   int64 `json:"id"`
		User struct {
			Login string `json:"login"`
		} `json:"user"`
		Body        string `json:"body"`
		CreatedAt   string `json:"created_at"`
		SubmittedAt string `json:"submitted_at"`
	}
	if json.Unmarshal(raw, &body) != nil || body.ID <= 0 {
		return dashboard.CommentFact{}
	}
	at := body.CreatedAt
	if written == "submitted_at" {
		at = body.SubmittedAt
	}
	c := dashboard.CommentFact{ID: strconv.FormatInt(body.ID, 10), Author: body.User.Login, Body: body.Body, At: unixOf(at), Kind: kind}
	switch p.Action {
	case "created", "submitted":
		c.Write = dashboard.WriteCreated
	case "edited":
		c.Write = dashboard.WriteEdited
	case "deleted":
		c.Write = dashboard.WriteDeleted
	}

	return c
}

// unixOf is the Unix second of an RFC 3339 time, or 0 for any other text.
func unixOf(s string) int64 {
	t, err := time.Parse(time.RFC3339, s)
	if err != nil {
		return 0
	}

	return t.Unix()
}

// pullRequestKind is what an action did to a pull request, empty for one
// nothing declares.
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

// issueKind is what an action did to an issue, empty for one nothing declares.
func issueKind(action string) dashboard.FactKind {
	switch {
	case action == "closed", action == "deleted", action == "transferred":
		return dashboard.FactIssueClosed
	case action == "reopened":
		return dashboard.FactIssueReopened
	case slices.Contains(issueActions, action):
		return dashboard.FactIssueChanged
	}

	return ""
}

func addNumbered(c *dashboard.RepoChange, kind dashboard.FactKind, number int) {
	c.Facts = append(c.Facts, dashboard.Fact{Kind: kind, Forge: c.Forge, Repo: c.Repo, Number: number})
}

// repositoryKeys are the top-level keys a repository delivery can have.
var repositoryKeys = map[string]bool{
	"action": true, "changes": true, "repository": true, "sender": true,
	"organization": true, "installation": true, "enterprise": true,
}

// relists reports whether a delivery is a repository one that changes which
// repositories there are. Stars, labels, discussions and more share its action
// names, so it is told by having no subject but the repository: any other key
// rules it out.
func relists(action string, body []byte) bool {
	switch action {
	case "renamed", "transferred", "archived", "unarchived", "deleted":
	default:
		return false
	}

	return repositoryOnly(body)
}

// addRepositoryChange records a change to a repository itself, and reports
// whether the delivery was one: a change to which repositories there are, or to
// who can see one.
func (p *webhookBody) addRepositoryChange(c *dashboard.RepoChange, body []byte) bool {
	if relists(p.Action, body) {
		c.Relisted = true
		c.Deleted = p.Action == "deleted"
		addFact(c, dashboard.FactRepository, "", "")
		switch p.Action {
		case "archived":
			addFact(c, dashboard.FactArchived, "", "")
		case "unarchived":
			addFact(c, dashboard.FactUnarchived, "", "")
		}

		return true
	}

	return p.addVisibility(c, body)
}

// addVisibility records a repository made public or private, and reports
// whether the delivery was one. The action says which way; the body's own word
// for the visibility may only refine a privatization to internal, and one that
// contradicts the action, or that isn't one of the three, states nothing, so
// the fact is still sent to have the repository fetched.
func (p *webhookBody) addVisibility(c *dashboard.RepoChange, body []byte) bool {
	if (p.Action != "publicized" && p.Action != "privatized") || !repositoryOnly(body) {
		return false
	}
	addFact(c, dashboard.FactVisibility, "", "")
	last := &c.Facts[len(c.Facts)-1]
	last.At = unixOf(p.Repository.UpdatedAt)
	last.Visibility = statedVisibility(p.Action, p.Repository.Visibility)
	p.addPublicity(c, p.Action == "publicized")

	return true
}

// statedVisibility is what a publicized or privatized action, and the body's
// own word for the visibility, agree on, empty when the word isn't one of the
// three or contradicts the action. A privatization may be to internal.
func statedVisibility(action, said string) dashboard.Visibility {
	got := normaliseVisibility(said)
	switch {
	case said == "" && action == "publicized", got == dashboard.VisibilityPublic && action == "publicized":
		return dashboard.VisibilityPublic
	case said == "" && action == "privatized":
		return dashboard.VisibilityPrivate
	case action == "privatized" && got != dashboard.VisibilityPublic:
		return got
	default:
		return ""
	}
}

// repositoryOnly reports whether a body has no key but a repository
// delivery's.
func repositoryOnly(body []byte) bool {
	var keys map[string]json.RawMessage
	if err := json.Unmarshal(body, &keys); err != nil {
		return false
	}
	for key := range keys {
		if !repositoryKeys[key] {
			return false
		}
	}

	return true
}

// addTo records a ruleset change. The first fact is of the ruleset itself and
// names no branch, so every row of the repository is read again, and whatever
// the ruleset stated before is taken back. One more follows for each branch the
// ruleset now requires to be up to date, to be set against a read. The other
// targets rule nothing a row shows.
func (r *webhookRuleset) addTo(c *dashboard.RepoChange, action, defaultBranch string) {
	switch r.Target {
	case "tag", "push", "repository":
		return
	}
	fact := dashboard.Fact{Kind: dashboard.FactBranchRule, Forge: c.Forge, Repo: c.Repo, Ruleset: r.ID, At: unixOf(r.UpdatedAt)}
	c.Facts = append(c.Facts, fact)
	if action == "deleted" {
		return
	}
	for _, branch := range r.upToDateBranches(defaultBranch) {
		fact.Branch, fact.Rule, fact.UpToDate = branch, branch, dashboard.UpToDateRequired
		c.Facts = append(c.Facts, fact)
	}
}

// upToDateBranches are the branches the ruleset names outright and requires to
// be up to date with their base. A ruleset that doesn't ask states nothing,
// since classic protection or another ruleset may. Patterns and exclusions
// would take GitHub's own matching to resolve, so they state nothing either.
func (r *webhookRuleset) upToDateBranches(defaultBranch string) []string {
	strict := false
	for _, rule := range r.Rules {
		strict = strict || rule.Type == "required_status_checks" && rule.Parameters.Strict
	}
	if !strict || r.ID == 0 || r.Enforcement != "active" || len(r.Conditions.RefName.Exclude) > 0 {
		return nil
	}
	var out []string
	for _, ref := range r.Conditions.RefName.Include {
		branch, named := strings.CutPrefix(ref, "refs/heads/")
		if ref == "~DEFAULT_BRANCH" {
			branch, named = defaultBranch, true
		}
		if named && branch != "" && !strings.ContainsAny(branch, `*?[\`) && !slices.Contains(out, branch) {
			out = append(out, branch)
		}
	}

	return out
}

// Forget implements dashboard.FactForgetter: it drops the remembered answers a
// delivery makes stale, so the fetch it causes asks again.
func (c *Client) Forget(f dashboard.Fact) {
	switch f.Kind {
	case dashboard.FactAdvisory:
		owner, name, _ := strings.Cut(f.Repo, "/")
		key := c.advisoryKey(owner, name)
		c.advisories.cache.ExpireKey(key)
		c.advisories.lists.ExpireKey(key)
	case dashboard.FactSecretAlert:
		owner, name, _ := strings.Cut(f.Repo, "/")
		c.forgetSecretAlerts(owner, name)
	case dashboard.FactVulnerabilityReport:
		owner, name, _ := strings.Cut(f.Repo, "/")
		c.forgetVulnerabilityReports(owner, name)
	case dashboard.FactCodeScanningAlert:
		owner, name, _ := strings.Cut(f.Repo, "/")
		c.forgetCodeScanningAlerts(owner, name)
	case dashboard.FactBranchRule:
		c.requiredChecks.forgetRules(f.Repo + "@")
		c.upToDate.Forget(f.Repo + "@")
		c.linearHistory.Forget(f.Repo + "@")
	case dashboard.FactCheck:
		c.requiredChecks.forgetHeld(f.Commit)
	case dashboard.FactDeployment:
		c.dropDeployments(f.Repo)
		c.requiredChecks.forgetReviews(f.Repo)
	case dashboard.FactArchived, dashboard.FactUnarchived:
		// The repository's rows may be off the board, so it is read in full.
		c.stamps.forget(f.Repo)
	default:
	}
}

// Forget implements dashboard.FactForgetter for every installation: they are
// few, and one that remembers nothing of the repository has nothing to drop.
func (m *Multi) Forget(f dashboard.Fact) {
	for _, member := range m.members {
		if forgetter, ok := member.Source.(dashboard.FactForgetter); ok {
			forgetter.Forget(f)
		}
	}
}

// ExpireCached implements dashboard.CacheExpirer: the next fetch reads this
// credential's advisories again, and every branch's rules.
func (c *Client) ExpireCached() {
	mine := func(key string) bool { return strings.HasPrefix(key, c.statsCredential+" ") }
	c.advisories.cache.ExpireWhere(mine)
	c.advisories.lists.ExpireWhere(mine)
	c.advisories.secrets.ExpireWhere(mine)
	c.advisories.reports.ExpireWhere(mine)
	c.advisories.codeScanning.ExpireWhere(mine)
	c.requiredChecks.expireRules()
	c.upToDate.Expire("")
	c.linearHistory.Expire("")
}

// ExpireCached implements dashboard.CacheExpirer for every installation.
func (m *Multi) ExpireCached() {
	for _, member := range m.members {
		if expirer, ok := member.Source.(dashboard.CacheExpirer); ok {
			expirer.ExpireCached()
		}
	}
}

// forgetRules drops the required contexts of every branch whose key starts with
// prefix, and which commits had all of theirs: a new rule may ask for more.
func (r *requiredChecks) forgetRules(prefix string) {
	r.mu.Lock()
	defer r.mu.Unlock()
	r.rulesEpoch++
	maps.DeleteFunc(r.contexts, func(key string, _ requiredContexts) bool { return strings.HasPrefix(key, prefix) })
	clear(r.complete)
}

func (r *requiredChecks) forgetHeld(sha string) {
	r.mu.Lock()
	defer r.mu.Unlock()
	now := time.Now()
	// The deployments of the commit's runs are as old as the rest. One of an
	// unknown commit goes too, since it could be this one's.
	maps.DeleteFunc(r.reviews, func(_ int64, kept keptReview) bool { return kept.sha == sha || kept.sha == "" })
	if r.dropped == nil {
		r.dropped = map[string]time.Time{}
	}
	maps.DeleteFunc(r.dropped, func(_ string, at time.Time) bool { return now.Sub(at) > heldRunsTTL })
	r.dropped[sha] = now
	r.putHeld(sha, heldAnswer{forgotten: true, fetched: now, since: now})
}
