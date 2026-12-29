package dashboard

import (
	"context"
	"net/url"
	"time"

	"github.com/alrayyes/forge-dashboard/internal/apistats"
)

// Result is what one forge contributes to a Snapshot. Health.Reachable is
// false only for a fetch that failed outright (couldn't list repositories
// at all); a single repository's own fetch failing is logged and skipped by
// the Source and named in FailedRepos — a good forge with one broken repo
// still reports Reachable: true.
type Result struct {
	Health       ForgeHealth
	PullRequests []PullRequest
	Issues       []Issue
	// Repos is every repo this forge is tracking, regardless of whether
	// it currently has anything open — RepoCount alone can't name them,
	// and a repo with zero open pull requests/issues would otherwise
	// never appear in PullRequests/Issues' own Repo fields either.
	Repos []Repo
	// FailedRepos names the repos whose pull requests or issues could not be
	// fetched this time while the forge itself answered. Their rows are
	// missing from PullRequests and Issues, which says nothing about whether
	// they are gone, so the aggregator keeps the last ones it had (#1194).
	FailedRepos []FailedRepo
	// WebhookUnread names the repos whose webhook was not checked because the
	// read was cut short. The aggregator keeps what it last had for them.
	WebhookUnread []string
	// MainBranches is one row per repo this forge reads the default-branch CI
	// of (#1224). A repo whose read failed is in FailedRepos and missing here.
	MainBranches []MainBranch
	// Unchanged names the repos a Source skipped because its cheap probe saw
	// nothing change since it last fetched them. Their pull requests, issues and
	// default-branch rows are missing from this Result on purpose, and the
	// aggregator keeps the last ones it had. Only a Source that was given an
	// Incremental context sets it.
	Unchanged []string
	// Spent is what this fetch itself took from the forge's budgets, counted
	// by the Source from its own calls. Nil means the Source does not measure
	// it, so the reserve learns nothing from the fetch.
	Spent *Spend
	// Failed says which request failed and how, when the refresh failed. The
	// aggregator puts it on ForgeHealth.Failure (#4977); nil means the Source
	// has nothing to add and the failure is of the whole refresh.
	Failed *RequestFailure
}

// Spend is the points a fetch took from each budget. It is the type the
// transport tally collects, so a Source passes it on as it is.
type Spend = apistats.Spent

// FailedRepo is one repo a Source could not fully fetch, and which parts.
type FailedRepo struct {
	FullName     string
	PullRequests bool
	Issues       bool
	// MainBranch means the default-branch read failed (#1224).
	MainBranch bool
}

// Source is one forge's half of the aggregate. github.Source and
// forgejo.Source both implement it; the aggregator knows nothing about
// either forge beyond this.
type Source interface {
	Fetch(ctx context.Context) Result
	// Forge reports which forge this Source drives — how RefreshRepo
	// picks the one matching a webhook delivery's own forge out of an
	// Aggregator's sources.
	Forge() Forge
}

// InstanceHost is implemented by a Source whose forge is a self-hosted
// instance, and answers its address. What the app remembers about one
// instance's repositories (a hook visited, a choice armed) is no news about
// another's, so a caller that remembers such things scopes them by it. Checked
// by type assertion, like RepoRefresher.
type InstanceHost interface {
	Instance() string
}

// RepoRefresher is implemented by a Source that can refresh just one
// named repository instead of its whole configured scope — checked via
// a type assertion, the same optional-capability pattern RateLimiter
// uses, so a Source with no such shortcut doesn't need a no-op method.
// A webhook delivery already names the exact repo that changed; without
// this, the only way to pick up that change is Fetch's full scope, which
// for a large tracked-repo count is real, avoidable cost on every single
// delivery.
type RepoRefresher interface {
	FetchRepo(ctx context.Context, owner, name, fullName string) (prs []PullRequest, issues []Issue, err error)
}

// MainBranchRefresher is implemented by a Source that can re-read one
// repository's default branch (#1316). A webhook delivery for a finished check
// names the repo, and without this the repo's Branches row only moves on the
// next full poll, so a rerun that passed still reads as failed. Checked by type
// assertion, like RepoRefresher.
type MainBranchRefresher interface {
	FetchMainBranch(ctx context.Context, owner, name, fullName string) (MainBranch, error)
}

// WebhookChecker is implemented by a ForgeClient (or, for github.Client,
// a Source directly) that can report whether a repo already has a
// webhook pointed at this app — checked via a type assertion, the same
// optional-capability pattern RateLimiter uses. A client with no webhook
// path configured reports false for every repo without making an API
// call at all, not an error — the same "optional, degrades quietly"
// shape RateLimit's own nil pointer already uses.
type WebhookChecker interface {
	HasWebhook(ctx context.Context, owner, name string) (bool, error)
}

// WebhookManager is implemented by a ForgeClient (or, for github.Client,
// a Source directly) that can create or update this app's own webhook
// on one of its tracked repos — checked via a type assertion, the same
// optional-capability pattern RepoRefresher uses. A single method
// rather than separate Create/Edit ones: the caller doesn't know or
// care whether a matching hook already exists, only that one ends up
// correctly configured — deciding that, and finding an existing one via
// WebhookTargetsPath rather than creating a duplicate, is the client's
// own job.
type WebhookManager interface {
	EnsureWebhook(ctx context.Context, owner, name, targetURL, secret string) error
}

// WebhookUpgrader is implemented by a ForgeClient (or, for github.Client, a
// Source directly) that can bring an existing app-created webhook up to the
// event list the app subscribes to now (#1555). Unlike WebhookManager it never
// creates a hook, and it writes only when the hook is off or lacks an event:
// one hooks listing per call, plus one PATCH when it differs. It reports
// whether it wrote.
type WebhookUpgrader interface {
	UpgradeWebhook(ctx context.Context, owner, name, targetURL, secret string) (updated bool, err error)
}

// WebhookSecretRewriter is implemented by a ForgeClient (or, for github.Client,
// a Source directly) that can rewrite the secret of this app's existing hook
// (#4683). Forges never return a hook's secret, so the pass can't tell a stale
// one from a current one and writes it only once the secret is known to have
// changed. It never creates a hook, and reports whether it wrote.
type WebhookSecretRewriter interface {
	RewriteWebhookSecret(ctx context.Context, owner, name, targetURL, secret string) (rewritten bool, err error)
}

// WebhookSecretLedger is implemented by the WebhookCredentialSource that
// remembers which secret the hooks were last written with, as a fingerprint
// (#4683). It is how the pass learns a rotation happened. settings.Store
// satisfies it.
type WebhookSecretLedger interface {
	// WebhookSecretSynced is the fingerprint last recorded, "" before any.
	WebhookSecretSynced(ctx context.Context) (string, error)
	MarkWebhookSecretSynced(ctx context.Context, fingerprint string) error
}

// WebhookCoversEvents reports whether a hook's event list has every event want
// names. A hook may carry more (a user's own extra ticks); those are left.
func WebhookCoversEvents(have, want []string) bool {
	got := make(map[string]struct{}, len(have))
	for _, e := range have {
		got[e] = struct{}{}
	}
	for _, e := range want {
		if _, ok := got[e]; !ok {
			return false
		}
	}

	return true
}

// PullRequestMerger is implemented by a ForgeClient (or, for github.Client,
// a Source directly) that can merge one of its own pull requests —
// checked via a type assertion, the same optional-capability pattern
// WebhookManager uses. Takes no merge-method override: the caller always
// wants the repo's own configured default, and picking a method is each
// implementation's own job (GitHub asks the forge to pick its default;
// Forgejo's API has no such default and needs it looked up and passed
// explicitly).
type PullRequestMerger interface {
	MergePullRequest(ctx context.Context, owner, name string, number int, expectedHeadSHA string) error
}

// BranchDeletionOutcome is what became of a pull request's source branch
// after a merge that asked for it to be deleted.
type BranchDeletionOutcome string

const (
	// BranchDeleted means the branch is gone, including when the forge had
	// already removed it.
	BranchDeleted BranchDeletionOutcome = "deleted"
	// BranchSkipped means the branch was left alone on purpose, see the reason.
	BranchSkipped BranchDeletionOutcome = "skipped"
	// BranchDeleteFailed means the forge refused or couldn't be reached.
	BranchDeleteFailed BranchDeletionOutcome = "failed"
)

// BranchSkipReason is why a source branch was left alone.
type BranchSkipReason string

const (
	// SkipFork means the branch lives in another repo than the one merged into.
	SkipFork BranchSkipReason = "fork"
	// SkipDefaultBranch means the branch is the repo's default branch.
	SkipDefaultBranch BranchSkipReason = "default_branch"
	// SkipProtected means the forge protects the branch.
	SkipProtected BranchSkipReason = "protected"
	// SkipInUse means another open pull request has the branch as its head or base.
	SkipInUse BranchSkipReason = "in_use"
	// SkipUnsupported means the forge's client can't delete branches.
	SkipUnsupported BranchSkipReason = "unsupported"
)

// BranchDeletion is the fact a merge reports about the source branch. Reason
// is set only for a skipped branch.
type BranchDeletion struct {
	Outcome BranchDeletionOutcome
	Reason  BranchSkipReason
}

// PullRequestBranchDeleter is implemented by a ForgeClient (or, for
// github.Client, a Source directly) that can delete the source branch of a
// pull request that has just been merged, checked via a type assertion like
// PullRequestMerger. It answers a fact rather than an error: the merge has
// already landed, so a branch that can't be deleted must never read as a
// failed merge. A fork's branch, the default branch and a protected branch are
// left alone.
type PullRequestBranchDeleter interface {
	DeletePullRequestBranch(ctx context.Context, owner, name string, number int) BranchDeletion
}

// PullRequestAutoMerger is implemented by a ForgeClient (or, for
// github.Client, a Source directly) that can arm a pull request's own
// native auto-merge — checked via a type assertion, the same
// optional-capability pattern PullRequestMerger uses. Unlike
// MergePullRequest, GitHub's own enablePullRequestAutoMerge mutation
// asks for an explicit merge method rather than picking the repo's
// configured default itself, so implementations look the repo's allowed
// methods up and pick one the same way MergePullRequest's own
// mergeMethodFor does — no override exposed here either (#526).
type PullRequestAutoMerger interface {
	EnableAutoMerge(ctx context.Context, owner, name string, number int) error
}

// PullRequestAutoMergeDisabler is implemented by a ForgeClient (or, for
// github.Client, a Source directly) that can take a pull request's own
// native auto-merge back off: GitHub's disablePullRequestAutoMerge mutation
// (#1293). On Forgejo it cancels a merge scheduled on the forge (#1571);
// the app's own intent is dropped by the handler.
type PullRequestAutoMergeDisabler interface {
	DisableAutoMerge(ctx context.Context, owner, name string, number int) error
}

// PullRequestCloser is implemented by a ForgeClient (or, for github.Client,
// a Source directly) that can close one of its own pull requests without
// merging it — checked via a type assertion, the same optional-capability
// pattern PullRequestMerger uses. For a PR that turns out not to need
// merging at all (a duplicate, one whose content already landed another
// way), Close is the action that actually applies, not Merge.
type PullRequestCloser interface {
	ClosePullRequest(ctx context.Context, owner, name string, number int) error
}

// PullRequestReopener is implemented by a ForgeClient (or, for
// github.Client, a Source directly) that can reopen a pull request closed
// without merging: the undo for PullRequestCloser. The forge decides whether
// it can: a merged pull request, or one whose head branch was deleted or
// rewritten since, is refused.
type PullRequestReopener interface {
	ReopenPullRequest(ctx context.Context, owner, name string, number int) error
}

// ChecksRerunner is implemented by a ForgeClient (or, for github.Client, a
// Source directly) that can rerun the failed jobs of the CI on one of its
// pull requests (#698) — checked via a type assertion, the same optional-
// capability pattern PullRequestMerger uses. It reruns only what failed. An
// error of kind ForgeErrorConflict means there was no failed job it could
// rerun.
type ChecksRerunner interface {
	RerunFailedChecks(ctx context.Context, owner, name string, number int) error
}

// ChecksRerunProber is ChecksRerunner's read-only half (#3236): it finds what
// RerunFailedChecks would rerun and restarts nothing. It answers nil when a
// rerun would find a job, and an error of kind ForgeErrorConflict, with the
// sentence a person reads, when there is none. Bulk "Rerun failed checks"
// asks it before sending anything.
type ChecksRerunProber interface {
	CanRerunFailedChecks(ctx context.Context, owner, name string, number int) error
}

// DefaultBranchRerunner is implemented by a ForgeClient (or, for github.Client,
// a Source directly) that can rerun the failed jobs of the newest pipeline on a
// repository's default branch: the branch twin of ChecksRerunner. An error of
// kind ForgeErrorConflict means there was no failed job it could rerun.
// defaultBranch is the branch the Main branches row already names, so a forge
// that needs it doesn't look the repository up to learn it. The row's branch
// can lag a default-branch rename by one refresh, so the rerun targets the
// branch the page showed, not necessarily the live default.
type DefaultBranchRerunner interface {
	RerunFailedDefaultBranchChecks(ctx context.Context, owner, name, defaultBranch string) error
}

// RunCanceler is implemented by a ForgeClient (or, for github.Client, a Source
// directly) that can cancel one Actions workflow run. The run is the unit: no
// forge cancels a single job. A run that already finished, a token without
// write access to Actions and a forge without the route are refused with the
// forge's own reason.
type RunCanceler interface {
	CancelRun(ctx context.Context, owner, name string, runID int64) error
}

// RunApproval is what a person approves: a run, for the commit they looked at.
type RunApproval struct {
	RunID int64
	// Number is the pull request it was approved from, 0 for none.
	Number  int
	HeadSHA string
}

// RunApprover is implemented by a ForgeClient (or, for github.Client, a Source
// directly) that can approve a run waiting for approval: a held workflow, or a
// deployment waiting for a reviewer. Only GitHub has the routes.
type RunApprover interface {
	ApproveRun(ctx context.Context, owner, name string, approval RunApproval) error
}

// BranchUpdater is implemented by a ForgeClient (or, for github.Client, a
// Source directly) that can bring one of its own pull requests' head
// branch up to date with its base — checked via a type assertion, the
// same optional-capability pattern PullRequestMerger uses. accepted is
// true only for GitHub's async case (the update was scheduled as a
// background job, not finished yet, per GitHub's own PullRequestsService
// .UpdateBranch doc comment); every other outcome — Forgejo's own
// synchronous update, or GitHub's synchronous 200/201 case — returns
// false, since the update had already finished by the time this returns.
type BranchUpdater interface {
	UpdateBranch(ctx context.Context, owner, name string, number int) (accepted bool, err error)
}

// DependabotCommandBlocker is implemented by a Source whose comment
// credential Dependabot would refuse (#666) — Dependabot only honours
// commands from a user with push access, never a GitHub App. An empty
// reason means commands work. Optional, the same pattern
// PullRequestCommenter uses: a Source that doesn't implement it is
// treated as unblocked.
type DependabotCommandBlocker interface {
	DependabotCommandsBlockedReason() string
}

// DependabotCommandsBlockedReason returns src's reason Dependabot
// commands can't work through it, or "" when they can (or src doesn't
// say).
func DependabotCommandsBlockedReason(src Source) string {
	if b, ok := src.(DependabotCommandBlocker); ok {
		return b.DependabotCommandsBlockedReason()
	}

	return ""
}

// RerunChecksBlocker is implemented by a Source whose forge instance has no way
// to rerun checks (an old Forgejo with no rerun route). An empty reason means
// it can, or that nobody knows. Optional, like DependabotCommandBlocker.
type RerunChecksBlocker interface {
	RerunChecksBlockedReason() string
}

// RerunChecksBlockedReason returns src's reason checks can't be rerun on it, or
// "" when they can (or src doesn't say).
func RerunChecksBlockedReason(src any) string {
	if b, ok := src.(RerunChecksBlocker); ok {
		return b.RerunChecksBlockedReason()
	}

	return ""
}

// PullRequestCommenter is implemented by a ForgeClient (or, for
// github.Client, a Source directly) that can post a comment on one of its
// own pull requests — checked via a type assertion, the same
// optional-capability pattern BranchUpdater uses. Takes a plain body
// rather than exposing separate per-command methods: Dependabot's own
// comment-command interface (`@dependabot rebase`, `@dependabot recreate`)
// is just a PR comment with specific text, and it's the caller's job (the
// API handler, not this port) to restrict which bodies actually get sent
// rather than exposing a generic "post any comment" capability.
type PullRequestCommenter interface {
	CommentPullRequest(ctx context.Context, owner, name string, number int, body string) error
}

// CommandAck is what a forge shows of one Dependabot command comment (#1082):
// where the comment is and whether Dependabot reacted to it with a thumbs-up,
// which is how it says it received the command.
type CommandAck struct {
	CommentURL   string
	Acknowledged bool
}

// DependabotAckReader is implemented by a Source that can look up the command
// comment this app posted on a pull request and whether Dependabot has
// reacted to it. command is the exact comment body, and since is when the
// request was made, so an older comment with the same body is not mistaken
// for it. A pull request with no such comment yet gives a zero CommandAck.
// Optional, like PullRequestCommenter: only GitHub has Dependabot.
type DependabotAckReader interface {
	DependabotAck(ctx context.Context, owner, name string, number int, command string, since time.Time) (CommandAck, error)
}

// PullRequestLabeler is implemented by a ForgeClient (or, for
// github.Client, a Source directly) that can add a label to one of its
// own pull requests — checked via a type assertion, the same
// optional-capability pattern PullRequestCommenter uses. Implemented by
// both forges, unlike PullRequestCommenter: Renovate's own rebase/retry
// trigger is adding its configured label, and Renovate runs on GitHub
// and Forgejo alike.
type PullRequestLabeler interface {
	AddLabel(ctx context.Context, owner, name string, number int, label string) error
}

// PullRequestChecker is implemented by a ForgeClient (or, for
// github.Client, a Source directly) that can list the individual
// job/check runs against one of its own pull requests' head commit —
// checked via a type assertion, the same optional-capability pattern
// PullRequestLabeler uses. Fetched on demand by its own handler, never as
// part of a Source's own Fetch/FetchRepo: the eager refresh loop already
// re-fetches every open PR's collapsed CIStatus on its own cadence, and
// adding a per-job fetch to that same loop would multiply its cost by
// every open PR on every refresh for detail most PRs' rows are never
// opened for.
type PullRequestChecker interface {
	ListChecks(ctx context.Context, owner, name string, number int) ([]Check, error)
}

// DefaultBranchChecker is implemented by a ForgeClient (or, for github.Client, a
// Source directly) that can list the individual jobs of the newest pipeline on a
// repository's default branch: the branch twin of PullRequestChecker, answering
// in the same Check shape so one panel shows both. Fetched on demand by its own
// handler, never as part of a Source's Fetch, for the same cost reason.
type DefaultBranchChecker interface {
	ListDefaultBranchChecks(ctx context.Context, owner, name string) ([]Check, error)
}

// WebhookTargetsPath reports whether rawURL's path component is exactly
// path — how a Source recognizes "this hook is the one forge-dashboard
// itself would have created," regardless of the scheme or host a webhook
// was configured against. Matching on the path alone, not the full URL,
// is deliberate: this process may sit behind a reverse proxy whose
// public origin it has no independent way to know, and the webhook
// token in the path is already unique enough (256 bits of randomness)
// that a path match carries no real collision risk. An unparseable
// rawURL, or an empty path, never matches.
func WebhookTargetsPath(rawURL, path string) bool {
	if path == "" {
		return false
	}
	u, err := url.Parse(rawURL)
	if err != nil {
		return false
	}

	return u.Path == path
}

// PullRequestRef names one pull request on a forge, enough to look it up
// without its repo's other contents.
type PullRequestRef struct {
	Forge    Forge
	Owner    string
	Name     string
	FullName string
	Number   int
}

// PendingResult is what a PendingCheckRefresher learned about the pull requests
// it was asked about. Every ref lands in exactly one of the three lists.
type PendingResult struct {
	// Pulls are the pull requests that are still open, as they are now.
	Pulls []PullRequest
	// Closed are refs that merged or closed since they were last read.
	Closed []PullRequestRef
	// Failed are refs the forge could not answer (a repo that is gone, an
	// uninstalled one). The caller refreshes their repos one by one instead.
	Failed []PullRequestRef
}

// PendingCheckRefresher is implemented by a Source that can re-read the CI and
// auto-merge state of many pull requests across many repos in one request,
// instead of one scoped refresh per repo. Checked by type assertion, like
// RepoRefresher; a Source without it keeps the per-repo refresh. One ref the
// forge cannot answer lands in PendingResult.Failed and does not fail the call.
// A call that fails part way returns the answers it already has beside the error.
type PendingCheckRefresher interface {
	RefreshPending(ctx context.Context, refs []PullRequestRef) (PendingResult, error)
}

// BudgetReporter is implemented by a Source whose forge states its budgets on
// every response, so it knows them between full refreshes. owner and name ask
// for the budgets that reading that repo spends; both empty ask for the
// tightest the Source has. A budget it has not heard of is nil, and the
// snapshot's figure stands in. A zero RateLimit also says nothing is known, but
// lets nothing stand in: for a repo whose budget is not the one the snapshot
// shows.
type BudgetReporter interface {
	LatestBudgets(owner, name string) (graphQL, rest *RateLimit)
}

// SettledCheckProber is implemented by a Source (or the ForgeClient behind a
// GenericSource) whose forge sends no webhook when a finished check is rerun.
// It answers the highest id among a commit's statuses far more cheaply than a
// refresh, so the CI poll can tell whether a failed pull request is worth one.
type SettledCheckProber interface {
	LatestStatusID(ctx context.Context, owner, name, sha string) (int64, error)
}

// WebhookEventsReporter is implemented by a Source that knows which events the
// app's own hook on a repo subscribes to. confirmed is false when no check has
// found such a hook.
type WebhookEventsReporter interface {
	WebhookEvents(fullName string) (events []string, confirmed bool)
}

// WebhookGapReporter is implemented by a Source that notes when the app's own
// hook on a repo was last seen not to work, or was written: what happened on
// the repo before then may not have been delivered. Zero means never.
type WebhookGapReporter interface {
	WebhookGap(fullName string) time.Time
}

// IssueCloser is implemented by a ForgeClient (or, for github.Client, a Source
// directly) that can close one of its own issues, checked by type assertion
// like PullRequestCloser. Closing one that is already closed is not an error
// on either forge. reason is empty, or one the forge's capabilities say it
// records.
type IssueCloser interface {
	CloseIssue(ctx context.Context, owner, name string, number int, reason IssueCloseReason) error
}

// IssueCloseReason is why an issue was closed, in this API's own words. Empty
// means none was given.
type IssueCloseReason string

// The reasons a close can carry.
const (
	IssueCompleted  IssueCloseReason = "completed"
	IssueNotPlanned IssueCloseReason = "not_planned"
)

// MilestoneStateSetter closes or reopens one milestone, changing nothing else
// about it. number is the one ListMilestones reports. Closing leaves the
// milestone's open issues as they are.
type MilestoneStateSetter interface {
	SetMilestoneState(ctx context.Context, owner, name string, number int, state MilestoneState) error
}

// IssueReopener is the undo for IssueCloser.
type IssueReopener interface {
	ReopenIssue(ctx context.Context, owner, name string, number int) error
}

// IssueCommenter posts a comment on one of a forge's issues. Unlike
// PullRequestCommenter it carries what a person typed, so the caller bounds
// and trims the body; the forge is the judge of what it accepts.
type IssueCommenter interface {
	CommentIssue(ctx context.Context, owner, name string, number int, body string) error
}

// CacheExpirer is a Source that can be told to ask the forge again for what it
// still holds as current: advisories and branch rules. Only a person's refresh
// does so.
type CacheExpirer interface {
	ExpireCached()
}
