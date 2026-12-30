package api

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"log/slog"
	"math"
	"net/http"
	"slices"
	"strconv"
	"strings"
	"time"

	"github.com/alrayyes/forge-dashboard/internal/dashboard"
	"github.com/alrayyes/forge-dashboard/internal/settings"
)

// repoStatus is one tracked repo plus whether this app has ever recorded
// a signature-verified webhook delivery for it, and in which scope(s), if
// any, the signed-in user has ignored it (#363, #511) — both
// settings.Store's own concern, folded in here rather than on
// dashboard.Snapshot itself, since the dashboard package has no reason to
// know settings exists (see the issue this shipped against for why a live
// forge API check isn't used instead).
type repoStatus struct {
	Forge             dashboard.Forge      `json:"forge"`
	FullName          string               `json:"fullName"`
	URL               string               `json:"url"`
	LogoURL           string               `json:"logoUrl,omitempty"`
	Visibility        dashboard.Visibility `json:"visibility,omitempty"`
	HasWebhook        bool                 `json:"hasWebhook"`
	CanManageWebhooks bool                 `json:"canManageWebhooks"`
	Ignored           bool                 `json:"ignored"`
	IgnoredPRs        bool                 `json:"ignoredPRs"`
	IgnoredIssues     bool                 `json:"ignoredIssues"`
	AutoUpdateBranch  bool                 `json:"autoUpdateBranch"`
	RebaseBots        bool                 `json:"rebaseBots"`

	// WebhookLockedByConnection: the credential, not the user's role, is
	// why CanManageWebhooks is false (see dashboard.Repo).
	WebhookLockedByConnection bool `json:"webhookLockedByConnection,omitempty"`
	// FailingSince: when the repo's fetch first failed, while it keeps failing
	// (see dashboard.Repo). Absent for a repo that isn't failing.
	FailingSince *time.Time `json:"failingSince,omitempty"`
	// FailingForGood: the failure has outlasted the cutoff the refresh
	// schedule uses, so retrying has not helped. Absent otherwise.
	FailingForGood bool `json:"failingForGood,omitempty"`
	// WebhookReason is why a repo with no hook has none, when known (#4682).
	WebhookReason       dashboard.WebhookReason `json:"webhookReason,omitempty"`
	WebhookReasonDetail string                  `json:"webhookReasonDetail,omitempty"`
	// WebhookNextAttemptAt is when the pass asks the forge again after a refusal.
	WebhookNextAttemptAt *time.Time `json:"webhookNextAttemptAt,omitempty"`
	// AutoUpdateBranchOwn and RebaseBotsOwn say the repo keeps a choice of
	// its own for that control, whether or not it equals the default.
	AutoUpdateBranchOwn bool `json:"autoUpdateBranchOwn"`
	RebaseBotsOwn       bool `json:"rebaseBotsOwn"`
}

// repoDefaults matches components.schemas.RepoDefaults.
type repoDefaults struct {
	AutoUpdateBranch bool `json:"autoUpdateBranch"`
	RebaseBots       bool `json:"rebaseBots"`
}

// dashboardResponse is the wire shape for /api/v1/dashboard and its SSE
// stream: dashboard.Snapshot's own fields, with Repos replaced by the
// richer repoStatus shape above.
type dashboardResponse struct {
	// needsLines is which lines the Needs you lists have, for the stream to
	// compare. It is on no response.
	needsLines string

	GeneratedAt time.Time               `json:"generatedAt"`
	Forges      []dashboard.ForgeHealth `json:"forges"`
	// ConnectedForges describes every forge the viewer is connected to, also
	// one Forges has no entry for yet, so its rows can be drawn (#8921).
	ConnectedForges []dashboard.ConnectedForge `json:"connectedForges"`
	// SharedFailure is set only while every forge's latest refresh failed in
	// the same window, and says whether that looks like this server's own
	// fault (#4977). Omitted otherwise.
	SharedFailure *dashboard.SharedFailure `json:"sharedFailure,omitempty"`
	PullRequests  []pullRequestView        `json:"pullRequests"`
	Issues        []issueView              `json:"issues"`
	// FirstRefreshDone is true once there is something to show for this viewer:
	// their first refresh since the process started has finished (succeeded or
	// failed), or the snapshot already lists a forge, for instance one warmed
	// from the saved cache. It is false only while the page has nothing to
	// show, so it shows a loading state, not an empty board. Always serialized.
	FirstRefreshDone bool `json:"firstRefreshDone"`
	// OpenIssueCount is how many of Issues are real work, without the
	// housekeeping ones (#980). Issues already leaves out what the viewer's
	// own settings hide (#1630), so this follows them.
	OpenIssueCount int `json:"openIssueCount"`
	// SettingsHiddenIssueCount is how many open issues the viewer's own
	// settings left out of Issues (#1630). Always serialized, zero when none.
	SettingsHiddenIssueCount int `json:"settingsHiddenIssueCount"`
	// HideDependencyDashboard and IgnoredTitlesSet mirror the viewer's own
	// settings (#1630), always, so a client knows whether to draw its two
	// fields without reading GET /api/v1/settings. IgnoredTitlesSet is true when
	// the list is not empty, whether or not a pattern matches anything.
	HideDependencyDashboard bool `json:"hideDependencyDashboard"`
	IgnoredTitlesSet        bool `json:"ignoredTitlesSet"`
	// NavCounts is each nav badge's total and failed number (#1315), counted
	// from the lists above so they always agree with the pages.
	NavCounts navCounts `json:"navCounts"`
	// CountsByKind is NavCounts named after the data (#5256).
	CountsByKind countsByKind `json:"countsByKind"`
	Repos        []repoStatus `json:"repos"`
	// RepoDefaults is what a repo with no choice of its own follows.
	RepoDefaults repoDefaults `json:"repoDefaults"`
	// PageAutoUpdate is the two page settings, which override Repos and each
	// pull request's own choice while on.
	PageAutoUpdate pageAutoUpdateState `json:"pageAutoUpdate"`
	// WebhookOriginProblem is why no hook can be created while the public
	// origin stays as it is (#4682), stated once instead of on every repo.
	WebhookOriginProblem string `json:"webhookOriginProblem,omitempty"`
	// MainBranches is what GET /api/v1/main-branches answers, so the Main
	// branches page takes its rows from the same message as every other page
	// and keeps no poll of its own.
	MainBranches mainBranchesResponse `json:"mainBranches"`
	// HiddenDrafts is how many draft pull requests PullRequests leaves out
	// (#791). Always serialized, and zero when the request included drafts.
	HiddenDrafts int `json:"hiddenDrafts"`
	// HiddenDraftsByPage splits HiddenDrafts by the page that lists them, so a
	// page shows its Show drafts button only when it has a draft to reveal
	// (#3704). Always serialized.
	HiddenDraftsByPage hiddenDraftCounts `json:"hiddenDraftsByPage"`
	// HiddenDraftsByKind is HiddenDraftsByPage named after the data (#5256).
	HiddenDraftsByKind hiddenDraftsByKind `json:"hiddenDraftsByKind"`
	// HiddenPullRequests is how many pull requests the user hid that are still
	// open and not expired (#841). Always serialized. With includeHidden they
	// are in PullRequests, marked hidden, and still counted here.
	HiddenPullRequests int `json:"hiddenPullRequests"`
	// AutoMerged is what this app merged for the user in the last few
	// minutes, so the page can say so once the pull request has left.
	AutoMerged []autoMergedView `json:"autoMerged"`
	// QueuedActions is the signed-in user's own queue, waiting and finished
	// (#756).
	QueuedActions []dashboard.QueuedAction `json:"queuedActions"`
	// ReadIntervalSeconds is how often a client should re-read the dashboard
	// (#809). It lives in the response so a client keeps no interval of its
	// own. It is short until the first refresh since the process started has
	// finished, so the page picks fresh data up soon after it is ready, and
	// the normal one from then on. It follows that real state, not the
	// serialized FirstRefreshDone, which is also true for a snapshot restored
	// from the saved cache.
	ReadIntervalSeconds int `json:"readIntervalSeconds"`
	// RecentlyStarted is true for startupGrace after the process started. A
	// restart (an OOM kill, a deploy) empties the in-memory state, and the
	// first full refresh is the heaviest moment, so a forge that has not
	// answered yet is starting up, not down. Always serialized.
	RecentlyStarted bool `json:"recentlyStarted"`
}

// startupGrace is how long after a start the page words a forge that has not
// answered as starting up.
const startupGrace = 5 * time.Minute

// recentlyStarted reports whether startedAt is within startupGrace before now.
// A zero startedAt is unknown, not recent.
func recentlyStarted(startedAt, now time.Time) bool {
	return !startedAt.IsZero() && now.Sub(startedAt) < startupGrace
}

// clientReadInterval is what the API advises clients to re-read the
// dashboard at. A read serves the cached snapshot and never calls a forge, so
// this is not the backend's REFRESH_INTERVAL.
const clientReadInterval = 30 * time.Second

// firstLoadReadInterval is the advice while a viewer's first refresh has not
// finished: the page is showing a loading state, and a read held for
// firstLoadWait can come back empty. Waiting the full clientReadInterval then
// leaves the data unseen for half a minute after it is ready.
const firstLoadReadInterval = 2 * time.Second

// readInterval is the re-read advice for a response whose flag is done. It
// takes the flag the builder already computed, so the two cannot disagree.
func readInterval(done bool) time.Duration {
	if done {
		return clientReadInterval
	}

	return firstLoadReadInterval
}

// firstLoadWait is how long a read waits for an Aggregator's first refresh
// before answering with whatever the snapshot holds. A fresh process or a
// settings save leaves the snapshot empty until then, and an empty answer
// reads as "no pull requests" (#1194). Past it a slow forge shows its
// ForgeHealth rather than keeping the page waiting.
const firstLoadWait = 15 * time.Second

// firstLoadWait is how long a read waits for the first refresh: Deps.FirstLoadWait
// when set, else the default. Only a test sets it.
func (d Deps) firstLoadWait() time.Duration {
	if d.FirstLoadWait > 0 {
		return d.FirstLoadWait
	}

	return firstLoadWait
}

// issueView is an issue as the API serves it: the snapshot's own fields plus
// whether it is a bot's housekeeping issue, decided here so every client
// agrees (#980).
type issueView struct {
	dashboard.Issue
	AuthorIsMe   *bool `json:"authorIsMe,omitempty"`
	Housekeeping bool  `json:"housekeeping"`
	// LastCommentIsMe says whether the signed-in user wrote the newest comment,
	// compared like AuthorIsMe. Absent with no comment, or no login to compare.
	LastCommentIsMe *bool `json:"lastCommentIsMe,omitempty"`
	// AuthorURL is the author's profile page on the forge, built here so no
	// client needs a rule per forge. Empty for a deleted account.
	AuthorURL string `json:"authorUrl"`
	// LinkedPullRequests are the open pull requests that will close this
	// issue, joined here from the snapshot's own pull requests.
	LinkedPullRequests []linkedPullRequest `json:"linkedPullRequests"`
	// MentionedByPullRequests are the open pull requests that mention this
	// issue without closing it.
	MentionedByPullRequests []linkedPullRequest `json:"mentionedByPullRequests"`
	// ReferencedByPullRequests are the open pull requests that reference this
	// issue (Refs, Related to, See, Part of) without closing it.
	ReferencedByPullRequests []linkedPullRequest `json:"referencedByPullRequests"`
	// ShippedIn lists the releases whose notes name this issue, oldest first.
	// Empty when none does.
	ShippedIn []dashboard.ShippedRelease `json:"shippedIn"`
}

// linkedPullRequest is one pull request that will close an issue, with the
// address on this dashboard that opens its pop-up.
type linkedPullRequest struct {
	Forge   dashboard.Forge `json:"forge"`
	Repo    string          `json:"repo"`
	Number  int             `json:"number"`
	Draft   bool            `json:"draft"`
	PageURL string          `json:"pageUrl"`
	// CI, Checks and AwaitingWorkflowApproval are the pull request's own
	// pipeline fields, passed through so a pill can draw the same status as
	// the pull request's row.
	CI                       dashboard.CIStatus    `json:"ci"`
	Checks                   dashboard.CheckCounts `json:"checks"`
	AwaitingWorkflowApproval bool                  `json:"awaitingWorkflowApproval"`
	// ChecksIncomplete is true while the forge has not listed every check, so
	// Checks counts some of them (#4299).
	ChecksIncomplete bool `json:"checksIncomplete"`
	// QueuedOnly is the pull request's own queuedOnly fact (#6660).
	QueuedOnly bool `json:"queuedOnly"`
	// FailingCI is the pull request's own failingCi fact, so a pill says the
	// failure beside a held run as the row does (#9196).
	FailingCI bool `json:"failingCi"`
	// Title is the pull request's title, for the pill's hover text (#4326).
	Title string `json:"title,omitempty"`
}

// pullRequestPage is the dashboard page that lists a pull request of kind.
func pullRequestPage(kind dashboard.PullRequestKind) string {
	switch kind {
	case dashboard.KindRelease:
		return "/releases.html"
	case dashboard.KindDependency:
		return "/bots.html"
	default:
		return "/pull-requests.html"
	}
}

// linkedPullRequests lists the pull requests that close issue, each with the
// address that opens it. Never nil.
func (b boardSettings) linkedPullRequests(index dashboard.ClosingIndex, issue dashboard.Issue) []linkedPullRequest {
	return b.pullRequestPills(index.For(issue))
}

// pullRequestPills turns prs into the entries an issue lists, each with the
// address that opens it. Never nil.
func (b boardSettings) pullRequestPills(prs []dashboard.PullRequest) []linkedPullRequest {
	out := make([]linkedPullRequest, 0, len(prs))
	for _, pr := range prs {
		out = append(out, linkedPullRequest{
			Forge:  pr.Forge,
			Repo:   pr.Repo,
			Number: pr.Number,
			Draft:  pr.Draft,
			CI:     pr.CI,
			Checks: pr.Checks,
			Title:  pr.Title,

			AwaitingWorkflowApproval: pr.AwaitingWorkflowApproval,
			ChecksIncomplete:         pr.ChecksIncomplete,
			QueuedOnly:               dashboard.IsQueuedOnly(pr),
			FailingCI:                dashboard.IsFailingCI(pr),
			PageURL:                  pullRequestPage(dashboard.KindOf(pr, b.renovateAuthors)) + "?pr=" + string(pr.Forge) + "/" + pr.Repo + "/" + strconv.Itoa(pr.Number),
		})
	}

	return out
}

// closingIssue is one issue a pull request will close, with the address on
// this dashboard that opens the Issues page on its pop-up.
type closingIssue struct {
	dashboard.IssueRef
	PageURL string `json:"pageUrl"`
	// Relation is how the pull request relates to the issue: closes, refs or
	// mentions. One shape for all three, so a client words them from it.
	Relation string `json:"relation"`
	// Title is the issue's or pull request's title when the board holds it,
	// for the pill's hover text (#4326). Left out otherwise.
	Title string `json:"title,omitempty"`
	// Kind is "issue" or "pullRequest". The reference's own address says
	// /issues/ for both, so it is left out where the server can't tell: what
	// the board does not hold, unless the forge only closes issues.
	Kind string `json:"kind,omitempty"`
}

// The relations a pull request has to an issue.
const (
	relationCloses   = "closes"
	relationRefs     = "refs"
	relationMentions = "mentions"
)

// closingIssues adds the address to each of pr's closing references. Never nil.
func closingIssues(pr dashboard.PullRequest) []closingIssue {
	out := make([]closingIssue, 0, len(pr.ClosesIssues))
	// GitHub's closing list holds issues only. Forgejo's is read from the
	// description, where "Fixes #2" may name a pull request.
	kind := ""
	if pr.Forge == dashboard.ForgeGitHub {
		kind = kindIssue
	}
	for _, ref := range pr.ClosesIssues {
		ref.State = stateOrUnknown(ref.State)
		out = append(out, closingIssue{
			IssueRef: ref,
			PageURL:  dashboard.IssuePageURL(pr.Forge, ref.Repo, ref.Number),
			Relation: relationCloses,
			Kind:     kind,
		})
	}

	return out
}

// stateOrUnknown names a state nobody read as unknown, so the field is always
// set and unknown is never mistaken for open or closed.
func stateOrUnknown(s dashboard.IssueState) dashboard.IssueState {
	if s == "" {
		return dashboard.IssueStateUnknown
	}

	return s
}

// mentionedIssue is one issue or pull request a pull request mentions without
// closing it. Tracked says whether the dashboard holds it as an open issue, so
// PageURL opens its dialog; otherwise a client links to URL on the forge.
type mentionedIssue struct {
	closingIssue
	Tracked bool `json:"tracked"`
}

// What a closed, mentioned or referenced item is, as ItemReference words it.
const (
	kindIssue       = "issue"
	kindPullRequest = "pullRequest"
)

// mentionedIssues lists what pr mentions, leaving out whatever it closes
// (GitHub's own closing list is the authority there). Nothing is tracked yet:
// resolveMentions sets that once the issues are known. Never nil.
func mentionedIssues(pr dashboard.PullRequest) []mentionedIssue {
	return withRelation(pr, pr.MentionedPlainly(), relationMentions)
}

// referencedIssues lists what pr references with Refs, Related to, See or Part of,
// less whatever it closes. Never nil.
func referencedIssues(pr dashboard.PullRequest) []mentionedIssue {
	return withRelation(pr, pr.RefsOnly(), relationRefs)
}

func withRelation(pr dashboard.PullRequest, refs []dashboard.IssueRef, relation string) []mentionedIssue {
	out := make([]mentionedIssue, 0, len(refs))
	for _, ref := range refs {
		ref.State = stateOrUnknown(ref.State)
		link := closingIssue{
			IssueRef: ref,
			PageURL:  dashboard.IssuePageURL(pr.Forge, ref.Repo, ref.Number),
			Relation: relation,
		}
		out = append(out, mentionedIssue{closingIssue: link})
	}

	return out
}

// resolveMentions marks each mention that is one of issues, the open issues
// the dashboard shows, as tracked. A repo name is compared without regard to
// case, since Forgejo writes a reference lowercased.
func resolveMentions(prs []pullRequestView, issues []issueView) {
	held := map[string]struct{}{}
	for _, issue := range issues {
		held[dashboard.IssueKey(issue.Forge, issue.Repo, issue.Number)] = struct{}{}
	}
	for i := range prs {
		for _, list := range [][]mentionedIssue{prs[i].MentionsIssues, prs[i].RefsIssues} {
			for j, m := range list {
				_, list[j].Tracked = held[dashboard.IssueKey(prs[i].Forge, m.Repo, m.Number)]
			}
		}
	}
}

// resolveTitles gives each closing, referencing and mentioning entry the title
// of the issue or pull request it names, when the board holds it, so a client
// can show it on hover (#4326), and says whether that is an issue or a pull
// request (#9028). What the board does not hold gets neither from here. A repo name is compared without regard to case, as in resolveMentions.
func resolveTitles(prs []pullRequestView, issues []dashboard.Issue, held []dashboard.PullRequest) {
	titles := map[string]string{}
	kinds := map[string]string{}
	for _, pr := range held {
		key := dashboard.IssueKey(pr.Forge, pr.Repo, pr.Number)
		titles[key], kinds[key] = pr.Title, kindPullRequest
	}
	// An issue and a pull request never share a number in one repo, so the
	// order of the two loops does not matter.
	for _, issue := range issues {
		key := dashboard.IssueKey(issue.Forge, issue.Repo, issue.Number)
		titles[key], kinds[key] = issue.Title, kindIssue
	}
	for _, pr := range prs {
		for j := range pr.ClosesIssues {
			c := &pr.ClosesIssues[j]
			key := dashboard.IssueKey(pr.Forge, c.Repo, c.Number)
			c.Title = titles[key]
			if kind, ok := kinds[key]; ok {
				c.Kind = kind
			}
		}
		for _, list := range [][]mentionedIssue{pr.MentionsIssues, pr.RefsIssues} {
			for j := range list {
				m := &list[j]
				key := dashboard.IssueKey(pr.Forge, m.Repo, m.Number)
				m.Title, m.Kind = titles[key], kinds[key]
			}
		}
	}
}

// pullRequestView is a pull request as the API serves it: the snapshot's own
// fields plus the actions it allows, worked out here so every client gets
// the same answer (#805). The snapshot type stays free of it.
type pullRequestView struct {
	dashboard.PullRequest
	// Kind is what sort of pull request this is, so a client needs no rule of
	// its own for release and dependency pull requests (#716).
	Kind           dashboard.PullRequestKind      `json:"kind"`
	AllowedActions []dashboard.ActionAvailability `json:"allowedActions"`
	// ClosesIssues shadows the snapshot's list to add the address on this
	// dashboard that opens each issue.
	ClosesIssues []closingIssue `json:"closesIssues"`
	// MentionsIssues shadows the snapshot's list the same way, without what
	// the pull request closes, and says which of them the dashboard holds.
	MentionsIssues []mentionedIssue `json:"mentionsIssues"`
	// RefsIssues is the same for the tickets it references with Refs, Related
	// to or See, less what it closes.
	RefsIssues []mentionedIssue `json:"refsIssues"`
	// ShippedIn lists the releases whose notes name this pull request, oldest
	// first. Empty when none does.
	ShippedIn []dashboard.ShippedRelease `json:"shippedIn"`
	// AuthorURL is the author's profile page on the forge, built here so no
	// client needs a rule per forge. Empty for a deleted account.
	AuthorURL string `json:"authorUrl"`
	// Status is what the pull request is waiting on or blocked by, for one
	// fixed place on a row (#1375). Null when nothing holds it back.
	Status *dashboard.Status `json:"status"`
	// ConflictNotice is the box for a conflict the forge hasn't confirmed
	// (#8934). Absent otherwise.
	ConflictNotice *dashboard.Notice `json:"conflictNotice,omitempty"`
	// ReadyToMerge and NeedsReview are the Ready and Needs review quick
	// filters' answers (#807), so a second client lists the same pull
	// requests the page does.
	ReadyToMerge bool `json:"readyToMerge"`
	NeedsReview  bool `json:"needsReview"`
	// FailingCI is the Failing CI filter's answer and the rule behind the menu
	// pill's Failed number (#1946): CI is failing and not only because a
	// workflow run is held for approval.
	FailingCI bool `json:"failingCi"`
	// QueuedOnly says every unfinished check waits for a runner and none is
	// running, finished ones or not (#6660, #9047). CI stays pending beside it.
	QueuedOnly bool `json:"queuedOnly"`
	// OutOfDate is the Out of date badge's and quick filter's answer (#4993):
	// behind its base with something left to merge, at any CI state.
	OutOfDate bool `json:"outOfDate"`
	// GreenBehindBase is the behind chip's answer (#4990): a green dependency
	// pull request that is behind its base with something left to merge, not a
	// draft, not hidden.
	GreenBehindBase bool `json:"greenBehindBase"`
	// NavBehind and NavConflict say whether this pull request adds to its page's
	// behindBase and inConflict nav counts (#4656), so a live update moves them
	// without holding a copy of the rule.
	NavBehind   bool `json:"navBehind"`
	NavConflict bool `json:"navConflict"`
	// ReviewRequestedFromMe is true when this open, non-draft pull request
	// asks the signed-in user to review it (#695), by the connected GitHub
	// login or else the username saved in Settings for its forge. False when
	// neither is known.
	ReviewRequestedFromMe bool `json:"reviewRequestedFromMe"`
	// AuthorIsMe says whether the signed-in user wrote it, by the same login as
	// above. Nil when none is known.
	AuthorIsMe *bool `json:"authorIsMe,omitempty"`
	// LastCommentIsMe says whether the signed-in user wrote the newest comment,
	// compared like AuthorIsMe. Absent with no comment, or no login to compare.
	LastCommentIsMe *bool `json:"lastCommentIsMe,omitempty"`
	// AutoMerge says why an armed pull request is waiting or stopped. Absent
	// when auto-merge isn't armed on it.
	AutoMerge *dashboard.AutoMergeStatus `json:"autoMerge,omitempty"`
	// AutoUpdate says whether the dashboard brings this pull request's branch
	// up to date by itself, from its own choice or its repo's setting, and
	// why a switch would do nothing for it.
	AutoUpdate dashboard.AutoUpdate `json:"autoUpdate"`
	// Queued is the safe action this user queued on the pull request that is
	// still waiting for the rate limit to reset, or null (#756).
	Queued *dashboard.QueuedAction `json:"queued"`
	// Hidden marks a pull request the user hid, in a response that asked for
	// them with includeHidden (#841). Without that they aren't listed at all.
	Hidden bool `json:"hidden,omitempty"`
	// HiddenUntil is when a timed hide ends. Absent for one that lasts until
	// the user restores it.
	HiddenUntil *time.Time `json:"hiddenUntil,omitempty"`
}

// publishActionNames swaps the row's action names for the ones a response
// gives (#6865). It copies the list, which may be shared.
func (pr *pullRequestView) publishActionNames() {
	actions := slices.Clone(pr.AllowedActions)
	for i := range actions {
		actions[i].Action = actions[i].Action.Public()
	}
	pr.AllowedActions = actions
	if pr.Status != nil {
		status := *pr.Status
		status.Action = status.Action.Public()
		pr.Status = &status
	}
}

// publicQueuedAction is q as a response gives it.
func publicQueuedAction(q dashboard.QueuedAction) dashboard.QueuedAction {
	q.Action = q.Action.Public()

	return q
}

func publicQueuedActions(items []dashboard.QueuedAction) []dashboard.QueuedAction {
	for i := range items {
		items[i] = publicQueuedAction(items[i])
	}

	return items
}

// queuedActions is the user's queue, never nil: the contract promises an array.
func (b boardSettings) queuedActions() []dashboard.QueuedAction {
	if b.queued == nil {
		return []dashboard.QueuedAction{}
	}

	return b.queued
}

// waitingQueuedAction is the action still waiting for the reset on pr, or nil.
func (b boardSettings) waitingQueuedAction(pr dashboard.PullRequest) *dashboard.QueuedAction {
	for _, q := range b.queued {
		if q.Status == dashboard.QueuedWaiting && q.Forge == pr.Forge && q.Repo == pr.Repo && q.Number == pr.Number {
			return &q
		}
	}

	return nil
}

// autoMergedView matches components.schemas.AutoMergedPullRequest.
type autoMergedView struct {
	Forge    dashboard.Forge `json:"forge"`
	FullName string          `json:"fullName"`
	Number   int             `json:"number"`
	MergedAt time.Time       `json:"mergedAt"`
	Message  string          `json:"message"`
}

// autoMerged lists the report's recent merges, newest first, as the message
// the page shows. Never nil: the contract promises an array.
func (b boardSettings) autoMerged() []autoMergedView {
	out := make([]autoMergedView, 0, len(b.autoMergeReport.Merged))
	for _, m := range b.autoMergeReport.Merged {
		out = append(out, autoMergedView{
			Forge: m.Forge, FullName: m.Repo, Number: m.Number, MergedAt: m.At,
			Message: "Auto-merged " + m.Repo + "#" + strconv.Itoa(m.Number) + " after checks passed",
		})
	}

	return out
}

// autoMergeStatus explains pr when the user armed auto-merge on it, or when
// the app has just cancelled it for them; nil otherwise.
func (b boardSettings) autoMergeStatus(pr dashboard.PullRequest) *dashboard.AutoMergeStatus {
	if pr.AutoMergeEnabled == nil || !*pr.AutoMergeEnabled {
		// Not armed now. If the app just cancelled it because the pull request
		// went empty, say so for a few minutes, so the row doesn't go quiet
		// without a reason (#1375).
		if c, ok := b.autoMergeReport.Cancelled[settings.AutoMergeKey(string(pr.Forge), pr.Repo, pr.Number)]; ok {
			return new(dashboard.CancelledAutoMergeStatus(c.Refusal))
		}

		return nil
	}
	var failure *dashboard.AutoMergeFailure
	if f, ok := b.autoMergeReport.Failures[settings.AutoMergeKey(string(pr.Forge), pr.Repo, pr.Number)]; ok {
		failure = &f
	}
	status := dashboard.AutoMergeStatusOf(pr, failure)
	if pr.AutoMergeHeldBy == dashboard.AutoMergeHeldByForge &&
		b.autoMergeReport.Overdue[settings.AutoMergeKey(string(pr.Forge), pr.Repo, pr.Number)] {
		status = dashboard.AutoMergeOverdueStatusOf(pr)
	}

	return &status
}

// boardView is what a request asks the board to include besides what it
// shows by default: drafts (#791) and the pull requests the user hid (#841).
type boardView struct {
	includeDrafts bool
	includeHidden bool
}

// buildDashboardResponse merges snap's tracked-repo list with the
// recorded webhook deliveries and ignored repos. HasWebhook is an OR of
// two signals: r's own live check (dashboard.WebhookChecker, against the
// forge's actual webhook list — see #238) and the delivery table below,
// so a repo whose live check errored or whose Source has no webhook path
// configured still reports true once a real delivery has ever arrived. A
// store failure degrades to the live signal alone (webhook coverage) or
// to "nothing ignored" (repo filtering) rather than failing the whole
// dashboard — the same "one broken piece doesn't take down the rest"
// resilience the rest of this package already applies to a single
// unreachable forge.
//
// An ignored repo (#363) is deliberately not excluded from Repos itself
// — only from PullRequests/Issues — so it still appears in Settings,
// Repositories with accurate coverage status and can still be un-ignored; see
// the issue's own "reversible, not destructive" design decision.
//
// Draft pull requests (#791) are left out unless includeDrafts, since nothing
// can be merged or updated on one, and are counted in HiddenDrafts instead.
// Ignored repos filter first, so HiddenDrafts counts only drafts in repos
// whose other pull requests would show.
//
// A pull request the user hid (#841) is left out unless view.includeHidden,
// and counted in HiddenPullRequests. Hides come before drafts, so a hidden
// draft is only in the hidden count.
func buildDashboardResponse(ctx context.Context, deps Deps, snap dashboard.Snapshot, view boardView) dashboardResponse {
	board := loadBoardSettings(ctx, deps)
	board.autoMergeReport = deps.Service.AutoMergeReport()
	board.refreshInterval = deps.Service.RefreshInterval()
	board.now = time.Now()
	board.forges = snap.Forges
	board.rebaseBots = board.rebaseBots.LockedBy(snap.Forges)
	board.readRepos = readRepos(snap.Repos)
	board.webhookOutcome = deps.Service.WebhookOutcome
	board.forgetClosedHides(ctx, deps.SettingsStore, snap)
	pullRequests, hiddenDrafts, hiddenPullRequests := board.pullRequestViews(snap.PullRequests, view)
	filter := loadIssueFilter(ctx, deps)
	issues, openIssues, settingsHidden := board.issueViews(snap.Issues, snap.PullRequests, filter)
	resolveMentions(pullRequests, issues)
	resolveTitles(pullRequests, snap.Issues, snap.PullRequests)

	branches, scheduledRead := board.scheduledBranchRows(ctx, deps.SettingsStore, snap)
	repos := board.repoStatuses(snap.Repos)
	done := firstRefreshDone(deps.Service)
	// A snapshot with forges in it was either refreshed or restored from the
	// last run, and either way there is something to show instead of a
	// loading state, unless it is empty only because a forge has not been
	// read yet. The short read interval still follows the real flag.
	shown := (done || len(snap.Forges) > 0) && !emptyUnread(snap)

	counts := buildCountsByKind(pullRequests, openIssues)
	if shown {
		counts.NeedsYou = deps.needs.current(ctx, deps, needsInputs{snap: snap, board: board, branches: branches, scheduledUnread: !scheduledRead})
	}
	counts.LeakedSecrets = deps.needs.leakedSecrets()
	counts.Milestones, counts.milestoneList = milestonesSeen(ctx, deps, snap, board.ignored)

	return dashboardResponse{
		needsLines:      deps.needs.lines(),
		GeneratedAt:     snap.GeneratedAt,
		Forges:          dashboard.WithActionLocks(dashboard.WithCapabilities(snap.Forges), board.now),
		SharedFailure:   dashboard.SharedFailureOf(snap.Forges),
		ConnectedForges: dashboard.Describe(deps.Service.ConnectedForges()),
		PullRequests:    pullRequests,
		Issues:          issues,
		OpenIssueCount:  openIssues,

		FirstRefreshDone: shown,

		SettingsHiddenIssueCount: settingsHidden,
		HideDependencyDashboard:  filter.hideHousekeeping,
		IgnoredTitlesSet:         filter.titlesSet,
		NavCounts:                counts.byPage(),
		CountsByKind:             counts,
		MainBranches:             buildMainBranchesResponse(snap.GeneratedAt, snap.Forges, branches, snap.Repos),
		Repos:                    repos,
		RepoDefaults:             repoDefaults{AutoUpdateBranch: board.autoUpdateBranch.Default, RebaseBots: board.rebaseBots.Default},
		PageAutoUpdate:           pageAutoUpdateState{PullRequests: board.pages.PullRequests, Bots: board.pages.Bots},
		WebhookOriginProblem:     webhookOriginProblem(repos, deps.PublicOrigin),
		HiddenDrafts:             hiddenDrafts.total(),
		HiddenDraftsByPage:       hiddenDrafts.byPage(),
		HiddenDraftsByKind:       hiddenDrafts,

		HiddenPullRequests: hiddenPullRequests,
		AutoMerged:         board.autoMerged(),
		QueuedActions:      board.queuedActions(),

		ReadIntervalSeconds: int(readInterval(done) / time.Second),
		RecentlyStarted:     recentlyStarted(deps.StartedAt, board.now),
	}
}

// emptyUnread reports a board with no pull requests because a forge is still
// on its first read, which is not an empty board.
func emptyUnread(snap dashboard.Snapshot) bool {
	return len(snap.PullRequests) == 0 && slices.ContainsFunc(snap.Forges, dashboard.ForgeHealth.NeverRead)
}

// firstRefreshDone is the snapshot's flag. When no Aggregator is running
// (warmUpAggregator found no saved settings), nothing will ever refresh and
// nothing is loading, so it reports true, or a page waiting on the flag would
// show its skeleton forever. Ensuring an empty Aggregator
// instead would change the stream and refresh endpoints, which answer 404
// while none runs.
func firstRefreshDone(m *dashboard.Service) bool {
	return m.FirstRefreshDone() || !m.Running()
}

// boardSettings is what the response is built with besides the snapshot: the
// user's own state for each repo, and their login on each forge.
type boardSettings struct {
	// refreshInterval is the configured wait between full refreshes, which
	// the failing-for-good cutoff is a multiple of.
	refreshInterval time.Duration
	// now is the one clock the payload is built against.
	now time.Time
	// forges is each host's health, which the claim rule reads for a row's
	// allowed actions (#3994).
	forges []dashboard.ForgeHealth
	// shipped says which releases name which items, the one answer both a row
	// and a dialog read, so no view works the pairs out for itself (#8357).
	shipped dashboard.ShippedIndex
	// readRepos is the repos not marked as an earlier answer.
	readRepos        map[string]bool
	webhookOutcome   func(dashboard.Forge, string) (dashboard.WebhookOutcome, bool)
	deliveries       map[string]struct{}
	ignored          map[string]settings.IgnoreScope
	autoUpdateBranch dashboard.RepoSetting
	rebaseBots       dashboard.RepoSetting
	// autoUpdateChoices are the pull requests with their own choice about
	// automatic branch updates, keyed by settings.AutoMergeKey.
	autoUpdateChoices map[string]bool
	autoMerge         map[string]struct{}
	autoMergeReport   dashboard.AutoMergeReport
	queued            []dashboard.QueuedAction
	// hidden are the pull requests the user hid, keyed by settings.AutoMergeKey (#841).
	hidden map[string]settings.HiddenPullRequest
	// needsYouHides are the Needs you items the user hid (#8462).
	needsYouHides needsYouHides
	logins        map[dashboard.Forge]string
	// renovateAuthors are the logins the user says are Renovate (#1062).
	renovateAuthors []string
	// pages are the two page settings.
	pages dashboard.PageAutoUpdate
}

// loadBoardSettings reads boardSettings. Each store failure degrades that one
// piece, to no delivery signal, nothing ignored, auto-update off or no login,
// and never fails the response.
func loadBoardSettings(ctx context.Context, deps Deps) boardSettings {
	store := deps.SettingsStore
	deliveries, err := store.WebhookDeliveries(ctx)
	if err != nil {
		deps.degrade(ctx, "could not load webhook deliveries for dashboard response", degradedWebhookDeliveries, err)
		deliveries = nil
	}
	ignored, err := store.IgnoredRepos(ctx)
	if err != nil {
		deps.degrade(ctx, "could not load ignored repos for dashboard response", degradedIgnoredRepos, err)
		ignored = nil
	}
	autoUpdateBranch, err := store.AutoUpdateBranchSetting(ctx)
	if err != nil {
		deps.degrade(ctx, "could not load auto-update-branch repos for dashboard response", degradedAutoUpdateBranchRepos, err)
		autoUpdateBranch = dashboard.RepoSetting{}
	}
	rebaseBots, err := store.RebaseBotsSetting(ctx)
	if err != nil {
		deps.degrade(ctx, "could not load rebase-bots repos for dashboard response", degradedRebaseBotsRepos, err)
		rebaseBots = dashboard.RepoSetting{}
	}

	autoUpdateChoices, err := store.PullRequestAutoUpdates(ctx)
	if err != nil {
		deps.degrade(ctx, "could not load pull request auto-update choices for dashboard response", degradedPullRequestAutoUpdate, err)
		autoUpdateChoices = nil
	}

	queued, err := store.QueuedActions(ctx)
	if err != nil {
		deps.degrade(ctx, "could not load queued actions for dashboard response", degradedQueuedActions, err)
		queued = nil
	}
	queued = publicQueuedActions(queued)

	autoMerge, err := store.AutoMergeIntents(ctx)
	if err != nil {
		deps.degrade(ctx, "could not load auto-merge intents for dashboard response", degradedAutoMergeIntents, err)
		autoMerge = nil
	}

	hidden, err := store.HiddenPullRequests(ctx, time.Now())
	if err != nil {
		deps.degrade(ctx, "could not load hidden pull requests for dashboard response", degradedHiddenPullRequests, err)
		hidden = nil
	}

	hides, err := loadHides(ctx, deps)
	if err != nil {
		deps.degrade(ctx, "could not load hidden Needs you items for dashboard response", degradedHiddenNeedsYou, err)
		hides = nil
	}

	logins, renovateAuthors := ownLogins(ctx, deps)

	return boardSettings{needsYouHides: hides, deliveries: deliveries, ignored: ignored, autoUpdateBranch: autoUpdateBranch, rebaseBots: rebaseBots, autoUpdateChoices: autoUpdateChoices, autoMerge: autoMerge, queued: queued, hidden: hidden, logins: logins, renovateAuthors: renovateAuthors, pages: loadPageAutoUpdate(ctx, deps), shipped: deps.Service.Shipped()}
}

// loadPageAutoUpdate reads the two page settings, both off when the store fails.
func loadPageAutoUpdate(ctx context.Context, deps Deps) dashboard.PageAutoUpdate {
	pages, err := deps.SettingsStore.PageAutoUpdate(ctx)
	if err != nil {
		deps.degrade(ctx, "could not load page auto-update settings for dashboard response", degradedPageAutoUpdate, err)

		return dashboard.PageAutoUpdate{}
	}

	return pages
}

// repoStatuses is the tracked-repo list with each repo's webhook coverage and
// the user's ignore and auto-update choices.
func (b boardSettings) repoStatuses(repos []dashboard.Repo) []repoStatus {
	out := make([]repoStatus, 0, len(repos))
	for _, r := range repos {
		key := settings.WebhookDeliveryKey(string(r.Forge), r.FullName)
		// A scoped refresh clears StaleSince but keeps the clock for the
		// refresh schedule, so only a still-stale row says it is failing.
		var failingSince *time.Time
		forGood := false
		if dashboard.ClaimOfRow(dashboard.ClaimState, r.StaleSince).State == dashboard.ClaimCarriedOver {
			failingSince = r.FailingSince
			forGood = dashboard.FailingForGood(r, b.refreshInterval, b.now)
		}
		hasWebhook := r.HasWebhook
		if !hasWebhook {
			_, hasWebhook = b.deliveries[key]
		}
		scope := b.ignored[key]
		out = append(out, repoStatus{
			Forge:             r.Forge,
			FullName:          r.FullName,
			URL:               r.URL,
			LogoURL:           r.LogoURL,
			Visibility:        r.Visibility,
			HasWebhook:        hasWebhook,
			CanManageWebhooks: r.CanManageWebhooks,
			Ignored:           scope.PRs || scope.Issues,
			IgnoredPRs:        scope.PRs,
			IgnoredIssues:     scope.Issues,
			AutoUpdateBranch:  b.autoUpdateBranch.Enabled(key),
			RebaseBots:        b.rebaseBots.Enabled(key),

			AutoUpdateBranchOwn: b.autoUpdateBranch.HasOwn(key),
			RebaseBotsOwn:       b.rebaseBots.HasOwn(key),

			WebhookLockedByConnection: r.WebhookLockedByConnection,
			FailingSince:              failingSince,
			FailingForGood:            forGood,
		}.withWebhookReason(b, r))
	}

	return out
}

// withWebhookReason says why a repo with no hook has none (#4682). A repo the
// credential can't administer has no_permission; one on a forge that can't be
// asked right now, or that the last pass found rate limited or down, is
// forge_unavailable; one the forge refused carries its reason and the time of
// the next attempt. A repo with a hook, or one nothing has been learned about
// yet, gets none.
func (s repoStatus) withWebhookReason(b boardSettings, r dashboard.Repo) repoStatus {
	if s.HasWebhook {
		return s
	}
	if !r.CanManageWebhooks {
		s.WebhookReason = reasonNoPermission

		return s
	}
	if !b.forgeServes(r.Forge) {
		s.WebhookReason = dashboard.WebhookUnavailable

		return s
	}
	if b.webhookOutcome == nil {
		return s
	}
	if o, ok := b.webhookOutcome(r.Forge, r.FullName); ok {
		s.WebhookReason = o.Reason
		s.WebhookReasonDetail = o.Detail
		if !o.NextAttempt.IsZero() {
			next := o.NextAttempt
			s.WebhookNextAttemptAt = &next
		}
	}

	return s
}

// reasonNoPermission is the API's reason for a repo the credential can't
// administer. The dashboard package has no outcome for it: the repo's own
// CanManageWebhooks already says so.
const reasonNoPermission dashboard.WebhookReason = "no_permission"

// forgeServes reports whether forge answered the last refresh with REST
// budget left. A forge missing from the health list counts as serving.
func (b boardSettings) forgeServes(forge dashboard.Forge) bool {
	for _, h := range b.forges {
		if h.Forge == forge {
			return dashboard.ForgeServesHookWork(h)
		}
	}

	return true
}

// webhookOriginProblem names why the pass creates no hook, when some repo
// would have got one: it has none and the credential could make it.
func webhookOriginProblem(repos []repoStatus, origin string) string {
	for _, r := range repos {
		if !r.HasWebhook && r.CanManageWebhooks {
			return dashboard.WebhookOriginProblem(origin)
		}
	}

	return ""
}

// authorIsMe compares an author with the signed-in login, which is empty when
// unknown. Forge logins aren't case sensitive.
func authorIsMe(author, login string) *bool {
	if author == "" || login == "" {
		return nil
	}
	mine := strings.EqualFold(author, login)

	return &mine
}

// isBotPullRequest also counts a Renovate branch in this repository as
// Renovate's, whatever its account is called.
func (b boardSettings) isBotPullRequest(pr dashboard.PullRequest, kind dashboard.PullRequestKind) bool {
	return dashboard.IsBotAuthor(pr.Author, pr.AuthorIsBot, b.renovateAuthors) ||
		(kind == dashboard.KindDependency && !pr.CrossRepository)
}

// pullRequestViews leaves out the pull requests of ignored repos, then the ones
// the user hid unless view.includeHidden, then the drafts unless
// view.includeDrafts. It says how many it hid of each of the last two.
func (b boardSettings) pullRequestViews(prs []dashboard.PullRequest, view boardView) (views []pullRequestView, hiddenDrafts hiddenDraftsByKind, hiddenPullRequests int) {
	out := make([]pullRequestView, 0, len(prs))
	for _, pr := range prs {
		if b.ignored[settings.WebhookDeliveryKey(string(pr.Forge), pr.Repo)].PRs {
			continue
		}
		kind := dashboard.KindOf(pr, b.renovateAuthors)
		pr.Approval = b.needsYouHides.markApproval(pr.Approval, pullRequestApprovalID(pr.Number), pr.Forge, pr.Repo)
		hide, isHidden := b.hidden[settings.AutoMergeKey(string(pr.Forge), pr.Repo, pr.Number)]
		// A dependency pull request can't be hidden (#7345): a hide kept from
		// before, or from before its author was known, is not honoured.
		isHidden = isHidden && kind != dashboard.KindDependency
		if isHidden {
			hiddenPullRequests++
			if !view.includeHidden {
				continue
			}
		}
		if pr.Draft && !view.includeDrafts && !isHidden {
			hiddenDrafts.add(kind)

			continue
		}
		pr = withAutoMergeIntent(pr, b.autoMerge)
		pr.AuthorIsBot = b.isBotPullRequest(pr, kind)
		actions := b.allowedActions(pr)
		item := pullRequestView{
			PullRequest:     pr,
			AuthorURL:       dashboard.ProfileURL(pr.Forge, dashboard.WebBase(pr.URL, pr.Repo), pr.Author),
			Kind:            kind,
			AuthorIsMe:      authorIsMe(pr.Author, b.logins[pr.Forge]),
			AllowedActions:  actions,
			LastCommentIsMe: authorIsMe(pr.LastCommentBy, b.logins[pr.Forge]),
			ClosesIssues:    closingIssues(pr),
			MentionsIssues:  mentionedIssues(pr),
			RefsIssues:      referencedIssues(pr),
			ShippedIn:       b.shipped.For(pr.Forge, pr.Repo, pr.Number),
			Status:          dashboard.PullRequestStatus(pr, actions),
			ConflictNotice:  dashboard.ConflictNotice(pr),
			ReadyToMerge:    dashboard.IsReadyToMerge(pr),
			NeedsReview:     dashboard.NeedsReview(pr),
			FailingCI:       dashboard.IsFailingCI(pr),
			QueuedOnly:      dashboard.IsQueuedOnly(pr),

			ReviewRequestedFromMe: dashboard.ReviewRequestedFrom(pr, b.logins[pr.Forge]),
			AutoMerge:             b.autoMergeStatus(pr),
			AutoUpdate:            b.autoUpdate(pr),
			Queued:                b.waitingQueuedAction(pr),
			Hidden:                isHidden,
		}
		item.MergeQueuePlace = item.MergeQueuePlace.Explained()
		item.OutOfDate = pr.IsOutOfDate()
		item.GreenBehindBase = item.countsAsBehind()
		item.NavBehind, item.NavConflict = item.holdsBehind(), item.holdsConflict()
		// Last: everything above reads the server's own action names.
		item.publishActionNames()
		if isHidden && !hide.Until.IsZero() {
			until := hide.Until
			item.HiddenUntil = &until
		}
		out = append(out, item)
	}

	return out, hiddenDrafts, hiddenPullRequests
}

// dependencyPullRequests names the open Dependabot and Renovate pull requests
// of snap by their hide key.
func (b boardSettings) dependencyPullRequests(snap dashboard.Snapshot) map[string]struct{} {
	out := map[string]struct{}{}
	for _, pr := range snap.PullRequests {
		if dashboard.KindOf(pr, b.renovateAuthors) == dashboard.KindDependency {
			out[settings.AutoMergeKey(string(pr.Forge), pr.Repo, pr.Number)] = struct{}{}
		}
	}

	return out
}

// forgetClosedHides deletes the hides of pull requests that are no longer open
// (#841), so the list can't grow without end, and drops them from b. It also
// deletes the hide of a dependency pull request (#7345), which can't be hidden:
// left stored, the refresh would go on holding its facts. A pull
// request counts as closed only when its forge answered and its repo is still
// tracked: an outage returns no pull requests, and that isn't a close. A
// failure to delete is logged and leaves the record for the next snapshot.
func (b *boardSettings) forgetClosedHides(ctx context.Context, store *settings.Store, snap dashboard.Snapshot) {
	if len(b.hidden) == 0 {
		return
	}
	index := indexSnapshot(snap)

	dependency := b.dependencyPullRequests(snap)
	var gone []settings.HiddenPullRequest
	for _, h := range b.hidden {
		_, isDependency := dependency[settings.AutoMergeKey(h.Forge, h.Repo, h.Number)]
		if isDependency || index.closed(h.Forge, h.Repo, h.Number) {
			gone = append(gone, h)
		}
	}
	if len(gone) == 0 {
		return
	}
	if err := store.ForgetHiddenPullRequests(ctx, gone); err != nil {
		slog.Warn("could not forget hidden pull requests that closed", "error", err)

		return
	}
	for _, h := range gone {
		delete(b.hidden, settings.AutoMergeKey(h.Forge, h.Repo, h.Number))
	}
}

// snapshotIndex answers whether a recorded pull request has closed.
type snapshotIndex struct {
	open      map[string]struct{}
	reachable map[dashboard.Forge]bool
	tracked   map[string]struct{}
}

func indexSnapshot(snap dashboard.Snapshot) snapshotIndex {
	idx := snapshotIndex{
		open:      make(map[string]struct{}, len(snap.PullRequests)),
		reachable: make(map[dashboard.Forge]bool, len(snap.Forges)),
		tracked:   make(map[string]struct{}, len(snap.Repos)),
	}
	for _, pr := range snap.PullRequests {
		idx.open[settings.AutoMergeKey(string(pr.Forge), pr.Repo, pr.Number)] = struct{}{}
	}
	for _, f := range snap.Forges {
		idx.reachable[f.Forge] = dashboard.ClaimOf(dashboard.ClaimState, f, true).State == dashboard.ClaimConfirmed
	}
	for _, r := range snap.Repos {
		idx.tracked[settings.WebhookDeliveryKey(string(r.Forge), r.FullName)] = struct{}{}
	}

	return idx
}

// closed is true only when the pull request is not open, its forge answered
// and its repo is still tracked: an outage returns no pull requests, and that
// isn't a close.
func (idx snapshotIndex) closed(forge, repo string, number int) bool {
	if _, isOpen := idx.open[settings.AutoMergeKey(forge, repo, number)]; isOpen {
		return false
	}
	if !idx.reachable[dashboard.Forge(forge)] {
		return false
	}
	_, isTracked := idx.tracked[settings.WebhookDeliveryKey(forge, repo)]

	return isTracked
}

// allowedActions is the pull request's actions, minus an offer to update its
// branch where the repo updates branches itself (#1080): the app is about to
// do it. A blocked entry stays, since auto-update can't resolve a conflict and
// the user needs to hear about it. A release-please pull request keeps its
// offer until its own switch is on: the repo's setting skips it, so nothing
// else brings it up to date (#1104, #5433). Merge's "behind" reason says who does.
func (b boardSettings) allowedActions(pr dashboard.PullRequest) []dashboard.ActionAvailability {
	actions := dashboard.BlockByForgeKind(
		dashboard.AllowedActionsOn(pr, b.renovateAuthors, b.now, b.hostsOf(pr)...),
		b.forges, pr.Forge)
	if !b.autoUpdate(pr).Enabled {
		// A release pull request ignores the repo's setting, so with the repo on
		// the row says its own switch is the way (#5433).
		if b.autoUpdateBranch.Enabled(settings.WebhookDeliveryKey(string(pr.Forge), pr.Repo)) && dashboard.KindOf(pr, b.renovateAuthors) == dashboard.KindRelease {
			return explainBehind(actions, "Use Update branch, or turn on auto-update for this pull request. A release pull request follows its own switch, not the repo's.")
		}

		return actions
	}
	left := slices.DeleteFunc(slices.Clone(actions), func(a dashboard.ActionAvailability) bool {
		return a.Action == dashboard.ActionUpdateBranch && a.Blocked == nil
	})
	if len(left) == len(actions) {
		return left
	}

	return explainBehind(left, "Auto-update is bringing it up to date automatically.")
}

// readRepos is the tracked repos whose rows are not marked as an earlier
// answer, by WebhookDeliveryKey.
func readRepos(repos []dashboard.Repo) map[string]bool {
	out := make(map[string]bool, len(repos))
	for _, r := range repos {
		if r.ReadSinceFailure() {
			out[settings.WebhookDeliveryKey(string(r.Forge), r.FullName)] = true
		}
	}

	return out
}

// hostsOf is the health pr's actions are judged by.
func (b boardSettings) hostsOf(pr dashboard.PullRequest) []dashboard.ForgeHealth {
	hosts := dashboard.HostsOf(b.forges, pr.Forge)
	if b.readRepos[settings.WebhookDeliveryKey(string(pr.Forge), pr.Repo)] {
		return dashboard.HostsForReadRepo(hosts)
	}

	return hosts
}

// autoUpdate is pr's automatic-update state: its page's setting when that is
// on, else its own choice when it has one, else its repo's setting.
func (b boardSettings) autoUpdate(pr dashboard.PullRequest) dashboard.AutoUpdate {
	repoAuto := b.autoUpdateBranch.Enabled(settings.WebhookDeliveryKey(string(pr.Forge), pr.Repo))
	var own *bool
	if choice, ok := b.autoUpdateChoices[settings.AutoMergeKey(string(pr.Forge), pr.Repo, pr.Number)]; ok {
		own = &choice
	}

	return b.pages.AutoUpdate(pr, b.renovateAuthors, b.forges, repoAuto, own)
}

// explainBehind rewrites the next step on Merge's "behind" reason.
func explainBehind(actions []dashboard.ActionAvailability, next string) []dashboard.ActionAvailability {
	for i, a := range actions {
		if a.Action == dashboard.ActionMerge && a.Blocked != nil && a.Blocked.Code == dashboard.ActionBehind {
			blocked := *a.Blocked
			blocked.Next = next
			actions[i].Blocked = &blocked
		}
	}

	return actions
}

// issueFilter is what a user's own settings leave out of the issues they see
// (#1630).
type issueFilter struct {
	hideHousekeeping bool
	// titlesSet is whether the user has saved any pattern.
	titlesSet bool
	titles    dashboard.TitlePatterns
}

// hides reports whether the settings leave issue out.
func (f issueFilter) hides(issue dashboard.Issue, housekeeping bool) bool {
	return (f.hideHousekeeping && housekeeping) || f.titles.Matches(issue.Title)
}

// loadIssueFilter reads the saved issue settings. A store failure, or a saved
// pattern that no longer compiles, degrades to showing more, never to failing
// the response.
func loadIssueFilter(ctx context.Context, deps Deps) issueFilter {
	creds, err := deps.SettingsStore.Get(ctx)
	if err != nil {
		if !errors.Is(err, settings.ErrNotFound) {
			deps.degrade(ctx, "could not load issue settings for dashboard response", degradedIssueSettings, err)
		}

		return issueFilter{}
	}
	titles, err := dashboard.CompileTitlePatterns(creds.IgnoredTitles)
	if err != nil {
		deps.degrade(ctx, "could not compile ignored title patterns for dashboard response", degradedIgnoredTitles, err)
	}

	return issueFilter{hideHousekeeping: creds.HideDependencyDashboard, titlesSet: len(creds.IgnoredTitles) > 0, titles: titles}
}

// issueViews leaves out the issues of ignored repos, then the ones filter
// hides, and counts the ones that are real work. It says how many the filter
// hid. Each carries the open pull requests that will close it, from prs, the
// snapshot's whole list: a draft or a hidden pull request counts, one in a
// repo whose pull requests are ignored does not.
func (b boardSettings) issueViews(issues []dashboard.Issue, prs []dashboard.PullRequest, filter issueFilter) (views []issueView, open, hidden int) {
	out := make([]issueView, 0, len(issues))
	visible := make([]dashboard.PullRequest, 0, len(prs))
	for _, pr := range prs {
		if !b.ignored[settings.WebhookDeliveryKey(string(pr.Forge), pr.Repo)].PRs {
			visible = append(visible, pr)
		}
	}
	index := dashboard.PullRequestsClosing(visible)
	mentions := dashboard.PullRequestsMentioning(visible)
	refs := dashboard.PullRequestsReferencing(visible)
	for _, issue := range issues {
		if b.ignored[settings.WebhookDeliveryKey(string(issue.Forge), issue.Repo)].Issues {
			continue
		}
		housekeeping := dashboard.IsHousekeepingIssue(issue)
		if filter.hides(issue, housekeeping) {
			hidden++

			continue
		}
		issue.AuthorIsBot = dashboard.IsBotAuthor(issue.Author, issue.AuthorIsBot, b.renovateAuthors)
		out = append(out, issueView{
			Issue:           issue,
			AuthorIsMe:      authorIsMe(issue.Author, b.logins[issue.Forge]),
			LastCommentIsMe: authorIsMe(issue.LastCommentBy, b.logins[issue.Forge]),
			Housekeeping:    housekeeping,

			AuthorURL: dashboard.ProfileURL(issue.Forge, dashboard.WebBase(issue.URL, issue.Repo), issue.Author),

			LinkedPullRequests:      b.linkedPullRequests(index, issue),
			MentionedByPullRequests: b.pullRequestPills(mentions.For(issue)),

			ReferencedByPullRequests: b.pullRequestPills(refs.For(issue)),
			ShippedIn:                b.shipped.For(issue.Forge, issue.Repo, issue.Number),
		})
		if !housekeeping {
			open++
		}
	}

	return out, open, hidden
}

// viewOf reads includeDrafts and includeHidden from the query. Only "true"
// opts in, so a missing or malformed value gets the default: drafts (#791) and
// hidden pull requests (#841) left out.
func viewOf(r *http.Request) boardView {
	q := r.URL.Query()

	return boardView{includeDrafts: q.Get("includeDrafts") == "true", includeHidden: q.Get("includeHidden") == "true"}
}

// dashboardFor returns the dashboard data currently held. Shared
// by handleDashboard and the MCP get_dashboard tool (mcp.go) so both read it
// the same way. Never blocks on either forge: Service.Get reads whatever
// the background refresh last assembled -- empty, not an error, when no
// credentials are saved in Settings yet.
func dashboardFor(ctx context.Context, deps Deps, view boardView) dashboardResponse {
	warmUpAggregator(ctx, deps)
	deps.Service.WaitFirstRefresh(ctx, deps.firstLoadWait())

	return buildDashboardResponse(ctx, deps, deps.Service.Get(), view)
}

// handleDashboard answers the signed-in user's own dashboard.
func handleDashboard(deps Deps) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		resp := dashboardFor(r.Context(), deps, viewOf(r))
		writeJSON(w, http.StatusOK, resp)
	}
}

// warmUpAggregator re-establishes the Aggregator from whatever was
// last saved in Settings, if the Service doesn't already have one
// running. The Service holds no state across a process restart
// — every deploy wipes it — and a request against an already-valid
// session cookie can arrive before the boot start has run or after a Stop,
// so without this a dashboard that survived a
// restart would show the zero-value empty snapshot forever, not just
// until the next scheduled refresh. Nothing saved yet is a
// no-op, same as Service.Get's empty-snapshot default.
//
// The Running() check is a fast path — cheap, and safe even if it races,
// since a false negative just falls through to EnsureIfAbsent below,
// which is what actually has to be race-safe: several requests
// landing in the same instant right after a restart (several
// browser tabs and an SSE reconnect, all reconnecting at once) used to
// each see "not running" from a bare Running() check and each spin up
// their own Aggregator with its own immediate Refresh — confirmed as a
// real, if not fully explained, contributor to a request-volume burst
// live in production.
func warmUpAggregator(ctx context.Context, deps Deps) {
	if deps.Service.Running() {
		return
	}
	creds, err := deps.SettingsStore.Get(ctx)
	if err != nil {
		if !errors.Is(err, settings.ErrNotFound) {
			slog.Warn("could not load settings to warm up dashboard", "error", err)
		}

		return
	}
	deps.Service.EnsureIfAbsent(deps.AppContext, deps.BuildSources(creds))
}

// handleDashboardRefresh triggers an immediate, out-of-band refresh of
// the signed-in user's own dashboard and blocks until it completes,
// returning the resulting snapshot — for retrying right away after a
// forge was only briefly unreachable, instead of waiting out the rest of
// the scheduled REFRESH_INTERVAL. A call inside the cooldown
// (Service.ForceRefresh) skips the fetch and says so with Retry-After.
//
// Passes deps.AppContext to RefreshNow, not r.Context(): coalescer.do
// only threads the *first* caller's context into the shared fetch — every
// later caller that arrives while a run is already in flight just waits
// on that same run. Using the request's own context here would mean a
// closed browser tab could cancel a refresh the scheduled ticker, or
// another tab's own force-refresh click, is depending on.
func handleDashboardRefresh(deps Deps) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		reread, err := wantsReread(w, r)
		if err != nil {
			writeJSON(w, http.StatusBadRequest, errorBody("the request body is not valid JSON"))

			return
		}
		refresh := deps.Service.ForceRefresh
		if reread {
			refresh = deps.Service.ForceReread
		}
		retryAfter, running := refresh(deps.AppContext)
		if !running {
			// No Aggregator running yet (Settings has never been saved) —
			// the same condition and message handleDashboardStream uses.
			writeJSON(w, http.StatusNotFound, errorBody("no background refresh is running yet"))

			return
		}
		if retryAfter > 0 {
			// Inside the cooldown: no fetch, the current snapshot and the
			// wait. Not a 429 -- the page calls this after every action, and
			// a refusal would leave the row stale (#809).
			w.Header().Set("Retry-After", strconv.Itoa(int(math.Ceil(retryAfter.Seconds()))))
		}
		writeJSON(w, http.StatusOK, buildDashboardResponse(r.Context(), deps, deps.Service.Get(), viewOf(r)))
	}
}

// wantsReread is whether the optional body asks for cached advisories and
// branch rules to be read again.
func wantsReread(w http.ResponseWriter, r *http.Request) (bool, error) {
	var body struct {
		Reread bool `json:"reread"`
	}
	err := json.NewDecoder(http.MaxBytesReader(w, r.Body, maxRequestBodyBytes)).Decode(&body)
	if errors.Is(err, io.EOF) {
		return false, nil
	}
	if err != nil {
		return false, fmt.Errorf("decode the refresh body: %w", err)
	}

	return body.Reread, nil
}

// handleDashboardStream pushes the signed-in user's own dashboard
// snapshot over Server-Sent Events every time their Aggregator produces
// a new one — most notably right after a verified webhook delivery
// triggers Service.RefreshNow, which is what turns that into a live
// update instead of something only the next scheduled refresh picks up.
//
// The frontend's own poll against GET
// /api/v1/dashboard keeps running unconditionally, connected or not: a
// browser or proxy that can't hold this connection open just never
// benefits from it, rather than the dashboard going stale silently.
func handleDashboardStream(deps Deps, watches *checkWatches) http.HandlerFunc {
	// The connections on one view build each published board once between them.
	boards := newBoardCache()

	return func(w http.ResponseWriter, r *http.Request) {
		flusher, ok := w.(http.Flusher)
		if !ok {
			serverError(w, r, errNoFlusher, "streaming not supported")

			return
		}

		warmUpAggregator(r.Context(), deps)

		ch, unsubscribe, ok := deps.Service.Subscribe()
		if !ok {
			// No Aggregator running yet (Settings has never been saved) —
			// a plain 404 rather than an open connection with nothing to
			// send. EventSource does not retry a non-200, so the page opens
			// the stream again itself (web/src/lib/data/dashboard-feed.ts).
			writeJSON(w, http.StatusNotFound, errorBody("no background refresh is running yet"))

			return
		}
		defer unsubscribe()

		// Read once: every event on this connection follows the choice it
		// opened with, and a client that changes its mind reconnects.
		view := viewOf(r)

		// A page that names itself (?sid=) can ask for the job lists of the
		// pull requests and branches it has open; they ride this stream as
		// "run" events, which the default message handler never sees.
		// Registered before the headers go out: the page may post its watch
		// the moment it sees the stream open.
		var feed *checkWatch
		var checkEvents <-chan []byte
		var onSnapshot func(dashboard.Snapshot)
		if sid := r.URL.Query().Get("sid"); sid != "" {
			if feed = watches.open(r.Context(), deps, sid); feed != nil {
				defer watches.close(sid, feed)
				checkEvents, onSnapshot = feed.out, feed.onSnapshot
			}
		}

		// Read before the headers go out too: a change made once the stream
		// shows open must reach it as a subject event, not be folded into
		// the first snapshot.
		initial := deps.Service.Get()

		w.Header().Set("Content-Type", "text/event-stream")
		w.Header().Set("Cache-Control", "no-cache")
		w.Header().Set("Connection", "keep-alive")
		w.WriteHeader(http.StatusOK)
		flusher.Flush()

		ended := recordStreamOpened(w, r, deps.ServerEvents)
		ended(streamSnapshots(r.Context(), deps.Drain.streamsStopped(), w, flusher, initial, ch, func(snap dashboard.Snapshot) *renderedBoard {
			return boards.render(snap, view, func() dashboardResponse {
				return buildDashboardResponse(sharedBuildContext(r.Context()), deps, snap, view)
			})
		}, checkEvents, onSnapshot))
	}
}

// streamSnapshots writes one server-sent event for each snapshot that arrives
// on ch, until the client goes away, stopped closes (the server is shutting
// down), ch closes, or a write fails. It returns which of those it was, as the
// stream event's code.
//
// The whole snapshot goes first, once, so a client that connects or reconnects
// starts from the full board. After that come only the per-subject events that
// differ from what this connection was last sent (see subjectFeed).
func streamSnapshots(ctx context.Context, stopped <-chan struct{}, w http.ResponseWriter, flusher http.Flusher, initial dashboard.Snapshot, ch <-chan dashboard.Snapshot, render func(dashboard.Snapshot) *renderedBoard, checkEvents <-chan []byte, onSnapshot func(dashboard.Snapshot)) string {
	var feed subjectFeed
	// A write to a client that has just left fails too, so ask which it was.
	failed := func() string {
		if ctx.Err() != nil {
			return streamClientGone
		}

		return streamWriteFailed
	}
	if !writeSnapshot(w, flusher, initial, render, onSnapshot, &feed) {
		return failed()
	}
	for {
		select {
		case <-ctx.Done():
			return streamClientGone
		case <-stopped:
			// Say so before the connection closes, so the page shows
			// "restarting" instead of a lost connection.
			writeEvent(w, flusher, "event: restarting\n", []byte(`{"restarting":true}`))

			return streamRestarting
		case data := <-checkEvents:
			if !writeEvent(w, flusher, "event: run\n", data) {
				return failed()
			}
		case snap, open := <-ch:
			if !open {
				return streamClosed
			}
			if !writeSnapshot(w, flusher, snap, render, onSnapshot, &feed) {
				return failed()
			}
		}
	}
}

// writeSnapshot renders one snapshot and writes it as an event. It reports
// whether the stream can go on.
func writeSnapshot(w http.ResponseWriter, flusher http.Flusher, snap dashboard.Snapshot, render func(dashboard.Snapshot) *renderedBoard, onSnapshot func(dashboard.Snapshot), feed *subjectFeed) bool {
	// Subscribe comes before the initial Get, so a snapshot can already be
	// queued that is older than the initial one. Writing it would send the
	// subjects back to an earlier state. An equal time still goes through: a
	// republish sends the current snapshot again for a change beside it.
	if feed.stale(snap.GeneratedAt) {
		return true
	}
	if onSnapshot != nil {
		onSnapshot(snap)
	}
	board := render(snap)
	// The whole snapshot is for a client that has just connected. After it the
	// stream names what changed, and a snapshot that changed nothing sends
	// nothing, so it is only marshalled for a connection that is not primed.
	if !feed.primed {
		data, err := board.wholeJSON()
		if err != nil || !writeEvent(w, flusher, "", data) {
			return false
		}
	}
	hasGitHub := slices.ContainsFunc(snap.Repos, func(r dashboard.Repo) bool { return r.Forge == dashboard.ForgeGitHub })
	digest := board.digest()
	// Both are asked every time: each remembers what it last saw.
	lists := feed.needsYou(snap.SecretAlertsRevision, hasGitHub)
	scheduled := feed.scheduledMoved(digest.scheduled)
	lines := feed.linesMoved(digest.needsLines)
	if (lists || scheduled || lines) && !writeEvent(w, flusher, "event: needsYou\n", []byte("{}")) {
		return false
	}
	if feed.milestonesMoved(digest.milestoneList) && !writeEvent(w, flusher, "event: milestones\n", []byte("{}")) {
		return false
	}
	for _, e := range feed.apply(digest) {
		if !writeEvent(w, flusher, "event: "+e.name+"\n", e.data) {
			return false
		}
	}

	return true
}

// writeEvent writes one server-sent event, named when prefix says so, and
// reports whether the client is still there.
func writeEvent(w http.ResponseWriter, flusher http.Flusher, prefix string, data []byte) bool {
	if _, err := fmt.Fprintf(w, "%sdata: %s\n\n", prefix, data); err != nil {
		return false
	}
	flusher.Flush()

	return true
}

// ownLogins is the signed-in user's own login on each forge, the linked
// account's, and the Renovate authors. A store
// failure degrades to "no login", so nothing is marked as requested.
func ownLogins(ctx context.Context, deps Deps) (map[dashboard.Forge]string, []string) {
	logins := map[dashboard.Forge]string{}
	var renovateAuthors []string
	if creds, err := deps.SettingsStore.Get(ctx); err == nil {
		renovateAuthors = creds.RenovateAuthors
		logins[dashboard.ForgeForgejo] = creds.ForgejoAccount
	}
	if login := linkedGitHubLogin(ctx, deps); login != "" {
		logins[dashboard.ForgeGitHub] = login
	}

	return logins, renovateAuthors
}

// OwnLogin is the signed-in user's own login on forge, or "" when it isn't known
// yet. The push service uses it to tell a review request for the user from one
// for someone else (#8043).
func OwnLogin(ctx context.Context, deps Deps, forge dashboard.Forge) string {
	logins, _ := ownLogins(ctx, deps)

	return logins[forge]
}

// linkedGitHubLogin is the linked account's login when it is already known, or
// "" with no account linked, a link that needs signing in again, or no answer
// from GitHub yet. It never waits for GitHub: every board read passes here.
func linkedGitHubLogin(ctx context.Context, deps Deps) string {
	store, forge := deps.SettingsStore, string(dashboard.ForgeGitHub)

	linked, err := store.HasOAuthToken(ctx, forge)
	if err != nil || !linked {
		return ""
	}

	if stale, err := store.OAuthNeedsSignIn(ctx, forge); err != nil || stale {
		return ""
	}

	return deps.GitHubOAuth.KnownLogin()
}
