// Package dashboard holds the domain model both forge clients produce and
// the aggregator that merges them into one snapshot. Neither forge client
// depends on the other; both only depend on this package's types.
package dashboard

import (
	"context"
	"slices"
	"time"
)

// Forge names one of the two forges this service talks to. Matches
// components.schemas.Forge in api/openapi.yaml.
type Forge string

// The only two forges this service knows how to talk to.
const (
	ForgeGitHub  Forge = "github"
	ForgeForgejo Forge = "forgejo"
)

// CIStatus is the combined result across every check reported against a
// pull request's head commit. Matches components.schemas.CIStatus.
type CIStatus string

// The combined result across every check on a pull request's head commit.
const (
	CISuccess CIStatus = "success"
	CIFailure CIStatus = "failure"
	CIPending CIStatus = "pending"
	CINone    CIStatus = "none"
	// CICancelled is a GitHub pull request whose only non-passing checks are
	// cancelled runs: nothing broke, and nothing is running to replace them
	// (#3301). It is not failing, and it is not a pass either, so the merge
	// rules that want CISuccess still wait.
	CICancelled CIStatus = "cancelled"
)

// CheckCounts is how many of a pull request's checks are in each state, read
// from the per-state counts the forge's own answer already holds, so it costs
// no extra request. Waiting is a check not started yet (queued, or pending on
// Forgejo, which does not tell the two apart). A run held for approval is none
// of the four: AwaitingWorkflowApproval says that. Always present, all zero
// when there are no checks. Matches components.schemas.CheckCounts.
type CheckCounts struct {
	Passed int `json:"passed"`
	// Skipped is how many of the Passed ones were skipped. It is inside Passed,
	// not beside it, so Passed stays every check that needed nothing more, and
	// a client that draws the two side by side must subtract Skipped from
	// Passed, or a skipped check is counted twice.
	Skipped int `json:"skipped"`
	Running int `json:"running"`
	Waiting int `json:"waiting"`
	Failed  int `json:"failed"`
	// Queued is how many of the Waiting ones are known not to have started. It
	// is inside Waiting, as Skipped is inside Passed. A wait the forge says
	// nothing more about, such as a pending commit status or a required check
	// nothing has reported, is not in it.
	Queued int `json:"queued,omitempty"`
	// Unknown is how many checks are in a state the server cannot grade: a
	// status or conclusion the forge added after this code was written. It is
	// none of the others, so a check nobody can name is not hidden in a count
	// that means something.
	Unknown int `json:"unknown"`
	// Cancelled is how many runs were cancelled, for a pull request and a
	// default branch alike, so the counts add up to the jobs the pipeline lists.
	// It is none of the other counts, as a cancelled run is everywhere else.
	Cancelled int `json:"cancelled,omitempty"`
	// Held is how many runs are held for approval, so the counts add up. A pull
	// request also says so with its own flag (AwaitingWorkflowApproval). Forgejo
	// does not tell a held job from a waiting one, so it never sets this.
	Held int `json:"held,omitempty"`
	// NotStarted is how many jobs are queued in a run that has already failed,
	// so nothing will start them. Forgejo leaves a job whose needs failed
	// blocked in the finished run and says pending for it. It is no wait, so it
	// is not Waiting, and no failure, so it is not Failed: it is a count of its
	// own, which keeps the counts adding up and a failed pull request failed.
	// Only Forgejo sets it.
	NotStarted int `json:"notStarted,omitempty"`
}

// MergeStatus is a pull request's mergeable/blocked state, as coarse as
// every forge this service talks to can agree on. Matches
// components.schemas.MergeStatus.
type MergeStatus string

// A forge only ever reports a handful of real distinctions here — GitHub's
// own mergeStateStatus has eight values, Forgejo's SDK has one plain bool
// — so this stays deliberately coarse rather than chasing GitHub's full
// enum. MergeUnknown covers both "the forge itself doesn't know yet" and
// "this service couldn't determine it."
const (
	MergeMergeable   MergeStatus = "mergeable"
	MergeConflicting MergeStatus = "conflicting"
	MergeBlocked     MergeStatus = "blocked"
	// MergeChecking is Forgejo's mergeable flag reading false on a pull
	// request whose base has moved, seen for less than about 90 seconds.
	// That is also what a pull request looks like while the forge rechecks
	// it after a base push, so the row says it is checking. It is time
	// limited: if the flag stays false for the same head and base it
	// becomes MergeConflicting (#3304).
	MergeChecking MergeStatus = "checking"
	MergeUnstable MergeStatus = "unstable"
	MergeUnknown  MergeStatus = "unknown"
)

// Label matches components.schemas.Label — a label's name and its real
// colour from the forge, not just the name.
type Label struct {
	Name  string `json:"name"`
	Color string `json:"color"`
}

// CheckState is one job/check's own status — the per-job detail CIStatus
// deliberately doesn't carry, since CIStatus is the combined result across
// every one of them. It is the server's internal enum, never sent: WithFacts
// turns it into the status and conclusion on the wire.
type CheckState string

// The states a single check/job can be in, coarse enough for both forges'
// real values to map onto: GitHub's check-run status/conclusion pair and
// combined-status "state", and Forgejo/Gitea Actions' own job status.
const (
	CheckQueued    CheckState = "queued"
	CheckRunning   CheckState = "running"
	CheckSuccess   CheckState = "success"
	CheckFailure   CheckState = "failure"
	CheckCancelled CheckState = "cancelled"
	CheckSkipped   CheckState = "skipped"
	CheckTimedOut  CheckState = "timed_out"
	// CheckAwaitingApproval is a GitHub workflow run held until a maintainer
	// approves it: it has no jobs yet, so it is neither queued nor failed.
	CheckAwaitingApproval CheckState = "awaiting_approval"
	// CheckUnknown is a check whose status or conclusion the server cannot
	// grade: a word the forge added after this code was written. It is not
	// queued and not failed, so no count that means either takes it.
	CheckUnknown CheckState = "unknown"
)

// WaitingFor says why a queued Forgejo job has not started: it waits on
// earlier jobs it needs, or for a runner to pick it up. A fact for the page
// to word; empty where the forge doesn't tell the two apart or the job isn't
// going to start.
type WaitingFor string

const (
	// WaitingForJobs is a job held back by the earlier jobs it needs.
	WaitingForJobs WaitingFor = "jobs"
	// WaitingForRunner is a job ready to run that no runner has picked up.
	WaitingForRunner WaitingFor = "runner"
)

// Check is one job/check run against a pull request's head commit — the
// per-job list a pipeline detail view shows, fetched on demand rather than
// eagerly for every PR on every refresh (see dashboard.PullRequestChecker).
// Matches components.schemas.Check.
type Check struct {
	Name string `json:"name"`
	// Status and Conclusion are the facts the stream sends: how far the job
	// got and, once it is completed, how it ended. WithFacts sets them from
	// State on the way out; the page works out what to show from them.
	Status     CheckStatus     `json:"status"`
	Conclusion CheckConclusion `json:"conclusion,omitempty"`
	// ReportedStatus is the forge's own word for a status the server cannot
	// grade, so the page can name it. WithFacts keeps it only while the
	// status is "unknown" and drops it otherwise. A finished job's word is
	// its Conclusion.
	ReportedStatus string `json:"reportedStatus,omitempty"`
	// State is the server's own one-word reading of the job, which decides
	// rerun, cancel and the main branch counts. It is not on the wire.
	State CheckState `json:"-"`
	// KnownQueued is the forge's own word that a queued job has not started,
	// which CheckCounts.Queued tallies. Set for Forgejo default branches only.
	// It is not on the wire.
	KnownQueued bool `json:"-"`
	// WaitingFor is why a queued job has not started, set for Forgejo jobs
	// only. Matches components.schemas.Check.waitingFor.
	WaitingFor WaitingFor `json:"waitingFor,omitempty"`
	// ReportedConclusion is the word the forge itself gave for how a finished
	// job ended (GitHub's conclusion, Forgejo's terminal status), kept raw
	// because the page, not the server, decides what it means. Empty while the
	// job is going and where the forge gives none, such as a legacy commit
	// status; WithFacts then folds State instead. Not on the wire as its own
	// key: it is sent as Conclusion.
	ReportedConclusion string `json:"-"`
	// URL is that job's own page on the forge that ran it — a GitHub
	// Actions job page, a Forgejo Actions job page, or a third-party CI's
	// own details page for the legacy commit-status case — never the
	// pull request's own page.
	URL string `json:"url"`
	// JobID is the Actions job (or check run) id the forge's log endpoint
	// takes, 0 and omitted for a legacy commit status or a held workflow,
	// which have no log to read.
	JobID int64 `json:"jobId,omitempty"`
	// RunID is the Actions workflow run the job belongs to and RunName that
	// run's workflow, set on every Actions job, finished or not. Whether the
	// run can still be cancelled, the unit a cancel acts on since no forge
	// cancels one job, is read from State. 0 and omitted for a legacy commit
	// status or a third-party check. A held GitHub workflow has one and no
	// JobID: it is what approving it takes. On GitHub the name and
	// number are best effort: the id comes from the job's address, and a failed
	// or partial lookup leaves them empty.
	RunID int64 `json:"runId,omitempty"`
	// Approvable says the check is a run waiting for an approval the server
	// can give, and HeadSHA is the commit its run is for, which the approval is
	// pinned to. These are left
	// out otherwise, so a client never asks which forge this is.
	Approvable bool   `json:"approvable,omitempty"`
	HeadSHA    string `json:"headSha,omitempty"`
	// HeadOwner owns the repository that commit is in, a fork's owner for a
	// fork's run: a comparison needs it, as owner:sha.
	HeadOwner string `json:"headOwner,omitempty"`
	RunName   string `json:"runName,omitempty"`
	// RunNumber is the forge's own number for that run (the one in its page
	// address), which tells two runs of one workflow apart. 0 and omitted when
	// the forge didn't say.
	RunNumber int64 `json:"runNumber,omitempty"`
	// Workflow is the workflow the check belongs to: GitHub's name for it,
	// Forgejo's file without the extension. Unlike RunName it is never a run's
	// own title. Empty and omitted for a check with no workflow, or when the
	// forge didn't say.
	Workflow string `json:"workflow,omitempty"`
	// Required reports whether the base branch's protection makes this
	// check block the merge. A pointer so "unknown" (nil, omitted from
	// the JSON) stays distinct from "advisory" (false): a token that
	// can't read protection, or a check whose protection name can't be
	// mapped, must not read as advisory.
	Required *bool `json:"required,omitempty"`
	// StartedAt and CompletedAt are when the forge says the job started and
	// finished, nil when it didn't say or the job hasn't got there. They are
	// the facts a duration is worked out from; the page does that sum.
	StartedAt   *time.Time `json:"startedAt,omitempty"`
	CompletedAt *time.Time `json:"completedAt,omitempty"`
	// RunAttempt is which attempt of its workflow run the job belongs to,
	// 0 and omitted when the forge doesn't number run attempts. GitHub does,
	// and keeps the run's id when it reruns. Runs are grouped and superseded
	// by it.
	RunAttempt int64 `json:"runAttempt,omitempty"`
	// JobAttempt is which attempt of this job alone it is, on a forge that
	// numbers them per job, 0 and omitted otherwise. Forgejo does: a rerun
	// bumps the job asked for and those that need it, and keeps their ids and
	// pages, so this is what tells the rerun's log from the first one's. It
	// says nothing about the run, so no sibling job is superseded by it.
	JobAttempt int64 `json:"jobAttempt,omitempty"`
	// Run is what the forge reported about the workflow run attempt the job
	// belongs to. It is nil where the forge gave none: a check with no run, a
	// run the forge's lists omit. The stream sends it once on the run's event,
	// not on each job, so it is not on the check's own JSON.
	Run *RunFacts `json:"-"`
	// WorkflowID and Event are the workflow of that run and what started it,
	// which tell two workflows of one name apart (#5116). 0 and "" where the
	// forge didn't say. Neither is on the wire.
	WorkflowID int64  `json:"-"`
	Event      string `json:"-"`
	// FailedStep names the step of a failed job that broke, and Excerpt is
	// part of its log around the failure as plain text, capped in length (#697). Both are
	// empty when the forge can't provide them (permission, expired logs, a
	// check that is not a job); nothing is invented. On Forgejo the failed
	// step is never set, and the excerpt costs one log read per failed job.
	FailedStep string `json:"failedStep,omitempty"`
	Excerpt    string `json:"excerpt,omitempty"`
	// LogAvailable says whether the job's log can be read now, and ExcerptURL
	// where a failed job's excerpt is read from when the list doesn't carry it.
	// WithLog sets both on the way out, so the page needs no forge name or
	// capability to choose. "unknown" is the server not knowing, never "unavailable".
	LogAvailable LogAvailability `json:"logAvailable,omitempty"`
	ExcerptURL   string          `json:"excerptUrl,omitempty"`
	// NotReported marks a required check the base branch names that no job or
	// status on the head commit has reported (#3305). It is not a job: it has
	// no page and no log, its status is queued, and it is in no count. The page
	// words it.
	NotReported bool `json:"notReported,omitempty"`
}

// ReviewDecision is where a pull request stands on code review. Matches
// components.schemas.ReviewState's decision.
type ReviewDecision string

// The coarse review states both forges can map onto. GitHub reports its
// own reviewDecision (null when no review is required, which becomes
// ReviewNone or a derived value); Forgejo has no such field, so
// DeriveReviewDecision builds one from its reviews and requested reviewers.
const (
	ReviewApproved         ReviewDecision = "approved"
	ReviewChangesRequested ReviewDecision = "changes_requested"
	ReviewRequired         ReviewDecision = "review_required"
	ReviewNone             ReviewDecision = "none"
)

// ReviewState matches components.schemas.ReviewState. A nil
// *ReviewState on PullRequest means the forge couldn't report review
// state, never "no reviews" (that is Decision == ReviewNone).
type ReviewState struct {
	Decision           ReviewDecision `json:"decision"`
	Approvals          int            `json:"approvals"`
	RequestedReviewers int            `json:"requestedReviewers"`
}

// DeriveReviewDecision builds a decision from counts, for forges with no
// decision field of their own: a standing change request wins, then any
// approval, then an outstanding review request, else nothing.
func DeriveReviewDecision(approvals, changesRequested, requested int) ReviewDecision {
	switch {
	case changesRequested > 0:
		return ReviewChangesRequested
	case approvals > 0:
		return ReviewApproved
	case requested > 0:
		return ReviewRequired
	default:
		return ReviewNone
	}
}

// PullRequest matches components.schemas.PullRequest in api/openapi.yaml.
type PullRequest struct {
	// Milestone is nil for a pull request in none, and then left out.
	Milestone *PullRequestMilestone `json:"milestone,omitempty"`

	Forge  Forge  `json:"forge"`
	Repo   string `json:"repo"`
	Number int    `json:"number"`
	Title  string `json:"title"`
	URL    string `json:"url"`
	Author string `json:"author"`
	// AuthorAvatarURL is the forge's own avatar URL for the author; empty
	// when the forge supplies none (a deleted account).
	AuthorAvatarURL string `json:"authorAvatarUrl"`
	// AuthorIsBot is the forge's own word that a bot wrote it. The API adds the
	// logins it knows as bots before serving it.
	AuthorIsBot bool `json:"authorIsBot,omitempty"`
	// FirstContribution is true only where the forge says this is the author's
	// first contribution to the repository; Forgejo says nothing.
	FirstContribution bool      `json:"firstContribution,omitempty"`
	Draft             bool      `json:"draft"`
	Labels            []Label   `json:"labels"`
	CreatedAt         time.Time `json:"createdAt"`
	UpdatedAt         time.Time `json:"updatedAt"`
	CI                CIStatus  `json:"ci"`
	// Checks says how many checks passed, are running, are waiting and
	// failed, so a client can show how far a pipeline is without opening it.
	Checks      CheckCounts `json:"checks"`
	MergeStatus MergeStatus `json:"mergeStatus"`
	// ConflictConfirmed is Forgejo's only, and set only with MergeConflicting.
	// True: a merge or update of this pull request was refused naming a
	// conflict. False: only the mergeable flag staying false past the check
	// window says so, which a forge that is still checking looks the same as.
	// Nil on GitHub, which reports conflicts itself (#3308).
	ConflictConfirmed *bool `json:"conflictConfirmed,omitempty"`
	// ConflictFiles are the files that refusal named, when it named any.
	ConflictFiles []string `json:"conflictFiles,omitempty"`
	// Behind is deliberately its own field, not folded into MergeStatus,
	// because the two aren't mutually exclusive on every forge: confirmed
	// live against a real Forgejo instance (a PR's own Mergeable field
	// stayed true after a new commit landed on its base, since Forgejo
	// doesn't recompute it synchronously — see mergeStatusFromMergeable's
	// own doc comment) — so a Forgejo PR can be both "mergeable" and
	// "behind" at once, and folding this into MergeStatus would force
	// picking one and losing the other. GitHub's mergeStateStatus is a
	// single enum where BEHIND and CLEAN can't both be true, but this
	// field stays orthogonal there too, for the same reason CI sits
	// beside MergeStatus rather than inside it: one fact per field.
	Behind bool `json:"behind"`
	// ForgeSaysBehind is GitHub naming "behind" as the merge state, which it
	// does only with no conflict. Behind alone can come from a comparison made
	// while GitHub was still working the state out.
	ForgeSaysBehind bool `json:"-"`
	// EditedByOthers is true when the head branch holds a commit its author
	// didn't make, such as a bot refreshing a lockfile on a Dependabot branch.
	// Dependabot refuses to rebase such a branch, so its pull request offers
	// Update branch instead (#4023). False when the forge can't say.
	EditedByOthers bool `json:"editedByOthers"`
	// BaseBranch and HeadBranch name the branch the pull request targets and
	// the branch it comes from (#860). A stack is worked out from them: B is
	// stacked on A when B's base branch is A's head branch.
	BaseBranch string `json:"baseBranch"`
	HeadBranch string `json:"headBranch"`
	// CrossRepository is true when the head branch lives in another
	// repository (a fork). Such a pull request is never part of a stack.
	CrossRepository bool `json:"crossRepository"`
	// Stack, StackedOn and StackChildren say where the pull request sits in
	// a stack of pull requests (#860); StackHistory.Annotate fills them. Stack and
	// StackedOn are null when there is none, and StackChildren is always a
	// list.
	Stack         *StackPosition `json:"stack"`
	StackedOn     *StackRef      `json:"stackedOn"`
	StackChildren []int          `json:"stackChildren"`

	// BotRequest is a Dependabot or Renovate rebase asked for through this
	// app and not settled yet (#808), or nil.
	BotRequest *BotRequest `json:"botRequest"`

	// AutoRebaseRequestedAt is when the auto-update pass last asked
	// Dependabot to rebase this pull request, set while it is still behind
	// and nothing has been pushed (#9370).
	AutoRebaseRequestedAt *time.Time `json:"autoRebaseRequestedAt,omitempty"`
	// UpdateRequest is an Update branch the forge accepted and that hasn't
	// shown up in a snapshot yet (#982).
	UpdateRequest *UpdateRequest `json:"updateRequest"`
	// RequestedReviewerLogins lists who was asked to review this pull
	// request, by login (#695). Teams have no login and are left out.
	// Always a list, empty when nobody was asked, so a client can range
	// over it without a nil check.
	RequestedReviewerLogins []string `json:"requestedReviewerLogins"`
	// ReviewComments counts the review comments on the pull request, not
	// ordinary conversation comments (#1335). 0 when there are none or the
	// forge didn't say.
	ReviewComments int `json:"reviewComments"`
	// ConversationComments counts the ordinary comments in the pull request's
	// conversation, kept apart from ReviewComments so a client that reads only
	// that one doesn't change (#1953). 0 when there are none.
	ConversationComments int `json:"conversationComments"`
	// LastCommentAt is when the newest comment, conversation or review, was
	// written (its creation time, not an edit), or nil when there are none or
	// the forge can't say (#4539). Forgejo leaves it nil: its payload has only
	// a count, and a timestamp would cost a request per pull request. GitHub
	// returns the oldest 30 review threads, so on a pull request with more a
	// newer comment in a later thread is missed and this can read older than
	// the truth.
	LastCommentAt *time.Time `json:"lastCommentAt,omitempty"`
	// LastCommentBy is the login of whoever wrote that newest comment (#8177).
	// Empty when there is none, when the account is deleted, and on a forge that
	// doesn't say who (Forgejo today).
	LastCommentBy string `json:"lastCommentBy,omitempty"`
	// CommentCount is every comment the pull request has, conversation and
	// review, or nil where the forge doesn't say who wrote the newest one, so a
	// client can tell "no comments" from "not known" (#8177).
	CommentCount *int `json:"commentCount,omitempty"`
	// ClosesIssues lists the issues this pull request will close when it
	// merges: GitHub's own closing references, or on Forgejo the closing
	// keywords in the description. Always a list, empty when there are none.
	ClosesIssues []IssueRef `json:"closesIssues"`
	// MentionsIssues lists the issues and pull requests the title or
	// description mentions without closing them (see MentionedIssueRefs).
	// Always a list, empty when there are none.
	MentionsIssues []IssueRef `json:"mentionsIssues"`
	// RefsIssues lists the issues the title or description references with
	// Refs, Ref, Related to, See or Part of (see ReferencedIssueRefs): work on a
	// ticket that stays open. Always a list, empty when there are none.
	RefsIssues []IssueRef `json:"refsIssues"`
	// UnresolvedThreads is how many review threads are still open, or nil when
	// the forge reports no resolved state (Forgejo), so a client shows the
	// count without an "open" state rather than a false zero.
	UnresolvedThreads *int `json:"unresolvedThreads"`
	// AwaitingWorkflowApproval is true when GitHub is holding a workflow run on
	// the head commit until someone approves it (#1280). Those runs count as
	// failing in CI, so a client uses this to say "waiting for approval"
	// instead of "check failed". Always present; false on Forgejo.
	AwaitingWorkflowApproval bool `json:"awaitingWorkflowApproval"`
	// Approval is the runs of the head the linked user can approve, nil when
	// there are none.
	Approval *Approval `json:"approval,omitempty"`
	// Rechecking is true while the checks, CI state and merge state shown were
	// read before a delivery the server trusts said they moved, and the pull
	// request is being read again. A check delivery sets it (on Forgejo, which
	// sends none per check, an Actions run delivery), and so does a push
	// to the pull request's head or base branch or a review that states a
	// verdict, once the forge's comparisons of that kind are proven, and a rerun
	// or cancel through this app sets it too. Those values are not guessed.
	// Left out when false.
	Rechecking bool `json:"rechecking,omitempty"`
	// RunAwaitingApproval is the same fact as waiting, not_waiting or unknown: unknown when
	// the forge's rollup was of an earlier commit or was not read, never not_waiting.
	// A fact for the client; the server sends no text.
	RunAwaitingApproval ApprovalWait `json:"runAwaitingApproval"`
	// ChecksIncomplete is true while the forge has not yet listed every check
	// of the head commit, so Checks counts some of them and the rest will
	// arrive. A fact for the client to word; the server sends no text. Always
	// present; false on GitHub, whose rollup says nothing about checks still to
	// be created.
	ChecksIncomplete bool `json:"checksIncomplete"`
	// PendingChecks names the checks the roll-up waits on that no job in the
	// pipeline shows: a pending status from an external CI, or a required
	// check nothing has reported (#4442). A fact for the client to word.
	PendingChecks []string `json:"pendingChecks,omitempty"`
	// FailingOnlyForApproval is true when held runs are the only reason CI reads
	// as failing: no job really failed. The menu pill counts such a pull
	// request in the total but not as failed. Server-side only, so the API shape
	// is unchanged.
	FailingOnlyForApproval bool `json:"-"`
	// DeploymentWaitOnly is true when AwaitingWorkflowApproval is set by a
	// deployment review alone. No run is held, so a new head isn't either, and
	// the rules that hold one back leave it out. Server-side only.
	DeploymentWaitOnly bool `json:"-"`
	// MergeRaw is what the forge said about mergeability before it became
	// MergeStatus. Server-side only: MergeStateLog reads it to explain a wait
	// chip.
	MergeRaw MergeRaw `json:"-"`
	// HeadSHA is the commit the pull request's head branch points at (#759).
	// A bot's rebase moves it, which shows the bot acted even when the pull
	// request is still reported behind, or wasn't behind to begin with.
	// Empty when the forge didn't say.
	HeadSHA string `json:"headSha"`
	// BaseSHA is the commit the base branch points at, not the one the pull
	// request forked from. A push to that branch is compared with it. Empty
	// when the forge didn't say. Server-side only.
	BaseSHA string `json:"-"`
	// MergeQueue says the base branch merges through a queue, so a merge adds
	// the pull request to it. Server-side only.
	MergeQueue bool `json:"-"`
	// MergeQueuePlace is the pull request's place in the merge queue, or why it
	// left the queue without merging. Nil for every other pull request.
	MergeQueuePlace *MergeQueuePlace `json:"mergeQueuePlace,omitempty"`
	// AutoUpdateFailure is why the last automatic update of this branch
	// didn't go through, nil when none failed. Server-side only: the API
	// serves it under autoUpdate.
	AutoUpdateFailure *AutoUpdateFailure `json:"-"`
	// LatestStatusID is the highest id among the head commit's statuses when the
	// row was read, so a newer one shows a finished check was rerun. Set by
	// Forgejo only (SettledCheckProber), 0 elsewhere. Server-side only.
	LatestStatusID int64 `json:"-"`
	// RenovateRebaseRequested is true when Renovate's rebase checkbox in the
	// description is ticked (#1349): a rebase is already waiting for Renovate.
	// Read from the description the list carries, so it costs no call. Not
	// sent to clients: AllowedActions turns it into a blocked renovate_rebase.
	RenovateRebaseRequested bool `json:"-"`
	// Empty reports whether merging this pull request would produce an
	// empty commit — its content already landed on the base branch some
	// other way (confirmed live: a mechanical version-bump PR whose branch
	// had already been merged into master through another route, leaving
	// Merge silently a no-op with nothing in the UI explaining why).
	// Deliberately conservative rather than
	// nilable like AutoMergeEnabled: a source that can't tell (a Forgejo
	// pull request whose Additions/Deletions/ChangedFiles came back nil) just leaves
	// this false, the same as a real non-empty diff — never a false
	// positive that would hide Merge on a pull request that still has
	// something to merge.
	Empty bool `json:"empty"`
	// AutoMergeEnabled is nil when it isn't known: a Forgejo pull request
	// whose timeline hasn't been read (or whose read failed, #1571) — the
	// same "doesn't report it" shape RateLimit's own nilable pointer
	// already uses, so an unknown never renders as a false "not enabled."
	AutoMergeEnabled *bool `json:"autoMergeEnabled,omitempty"`
	// AutoMergeHeldBy says who holds the auto-merge (#1596): this app, which
	// stores the intent and merges itself, or the forge, which scheduled the
	// merge. Set only while AutoMergeEnabled is true, and empty (omitted)
	// when the holder isn't known, so a client must not guess it.
	AutoMergeHeldBy AutoMergeHolder `json:"autoMergeHeldBy,omitempty"`
	// AutoMergeByAutomation is true when automation, not a person, armed the
	// forge's auto-merge (#6457). Only set when the forge says who armed it, so
	// false means a person did or the forge doesn't say, never "checked and no".
	AutoMergeByAutomation bool `json:"autoMergeByAutomation,omitempty"`
	// AutoMergeManager says who manages auto-merge on this pull request, armed
	// or not: this app (it stores the intent and merges) or the forge (its own
	// auto-merge). Empty (omitted) for a forge this build has no answer for, so
	// a client must not guess it or read it as "unavailable".
	AutoMergeManager AutoMergeHolder `json:"autoMergeManager,omitempty"`
	// BaseRequiresUpToDate is whether the base branch's protection requires a
	// pull request to be up to date before it merges (GitHub branch protection
	// "strict" or a ruleset's strict_required_status_checks_policy, Forgejo "block_on_outdated_branch", #3428). It is a fact about
	// the branch, read once per repo and cached. Only set on a behind pull
	// request, since that is the only one it matters for. Nil when unknown (the
	// protection can't be read, or no source reads it), so a client must not
	// guess it.
	BaseRequiresUpToDate *bool `json:"baseRequiresUpToDate,omitempty"`
	// AutoMergeAllowed is GitHub's per-viewer viewerCanEnableAutoMerge
	// answer (#738): false when GitHub would refuse "Enable auto-merge",
	// e.g. a stacked PR whose base branch has no protection rule. Nil when
	// unknown (Forgejo), so clients keep today's
	// behaviour rather than treating unknown as refused.
	AutoMergeAllowed *bool `json:"autoMergeAllowed,omitempty"`
	// MergeMethod is how this app's merge of this pull request will merge it.
	// Empty (omitted) when unknown, so a client must not guess it.
	MergeMethod MergeMethod `json:"mergeMethod,omitempty"`
	// MergeDeletesBranch is whether the head branch goes away when this app's
	// merge lands, sent without asking for it to be deleted. Nil when unknown.
	MergeDeletesBranch *bool `json:"mergeDeletesBranch,omitempty"`
	// Review is nil when the forge couldn't report review state (see
	// ReviewState), the same omit-when-unknown shape as AutoMergeEnabled.
	Review *ReviewState `json:"review,omitempty"`
}

// MergeMethod matches components.schemas.PullRequest's mergeMethod.
type MergeMethod string

// The ways a forge merges a pull request. Which of them a repo allows, or
// defaults to, is the forge's own setting.
const (
	MergeMethodMerge           MergeMethod = "merge"
	MergeMethodSquash          MergeMethod = "squash"
	MergeMethodRebase          MergeMethod = "rebase"
	MergeMethodRebaseMerge     MergeMethod = "rebase-merge"
	MergeMethodFastForwardOnly MergeMethod = "fast-forward-only"
)

// Issue matches components.schemas.Issue in api/openapi.yaml.
type Issue struct {
	Forge  Forge  `json:"forge"`
	Repo   string `json:"repo"`
	Number int    `json:"number"`
	Title  string `json:"title"`
	URL    string `json:"url"`
	Author string `json:"author"`
	// AuthorAvatarURL is the forge's own avatar URL for whoever filed the
	// issue; empty when the forge supplies none (a deleted account).
	AuthorAvatarURL string    `json:"authorAvatarUrl"`
	Labels          []Label   `json:"labels"`
	CreatedAt       time.Time `json:"createdAt"`
	UpdatedAt       time.Time `json:"updatedAt"`
	// Milestone is nil for an issue in none.
	Milestone *Milestone `json:"milestone"`
	// DueOn is a calendar date (2006-01-02), left out when there is none or
	// the forge has no due dates on issues.
	DueOn *string `json:"dueOn,omitempty"`
	// AuthorIsBot is the forge's own word that a bot wrote it. The API adds the
	// logins it knows as bots before serving it.
	AuthorIsBot bool `json:"authorIsBot,omitempty"`
	// FirstContribution is true only where the forge says this is the author's
	// first contribution to the repository; Forgejo says nothing.
	FirstContribution bool `json:"firstContribution,omitempty"`
	// LastCommentBy is the login of whoever wrote the issue's newest comment,
	// and LastCommentAt when. Both are left out when it has no comment (or, for
	// the login, a deleted commenter), and on a forge that doesn't say yet.
	// CommentCount is how many comments the issue has, left out where the forge
	// doesn't say, so a client can tell "no comments" from "not known".
	CommentCount  *int       `json:"commentCount,omitempty"`
	LastCommentBy string     `json:"lastCommentBy,omitempty"`
	LastCommentAt *time.Time `json:"lastCommentAt,omitempty"`
	// SubIssues is nil for an issue with none, and on a forge without them.
	SubIssues *SubIssueProgress `json:"subIssues,omitempty"`
	// BlockedBy is nil for an issue nothing open blocks, and on a forge
	// without issue dependencies or a repository that has them turned off.
	BlockedBy *BlockedBy `json:"blockedBy,omitempty"`
}

// BlockedBy matches components.schemas.BlockedBy.
type BlockedBy struct {
	// Open counts every blocker still open, listed or not.
	Open int `json:"open"`
	// Blockers names the first few, so a row can say what blocks it.
	Blockers []Blocker `json:"blockers,omitempty"`
}

// Blocker matches components.schemas.Blocker: an issue in any repository.
type Blocker struct {
	Repo   string `json:"repo"`
	Number int    `json:"number"`
}

// SubIssueProgress matches components.schemas.SubIssueProgress.
type SubIssueProgress struct {
	Done  int `json:"done"`
	Total int `json:"total"`
}

// MilestoneState matches components.schemas.Milestone's state.
type MilestoneState string

// A milestone is open until someone closes it.
const (
	MilestoneOpen   MilestoneState = "open"
	MilestoneClosed MilestoneState = "closed"
)

// PullRequestMilestone matches components.schemas.PullRequestMilestone: what a
// row needs to name the milestone and open its dialog (#7198).
type PullRequestMilestone struct {
	Number int    `json:"number"`
	Title  string `json:"title"`
	// OpenCount and ClosedCount are issues only, as on Milestone, and are left
	// out (not zero) while the milestone's counts aren't known.
	OpenCount   *int `json:"openCount,omitempty"`
	ClosedCount *int `json:"closedCount,omitempty"`
}

// Milestone matches components.schemas.Milestone in api/openapi.yaml.
type Milestone struct {
	Number int            `json:"number"`
	Title  string         `json:"title"`
	State  MilestoneState `json:"state"`
	// DueOn is a calendar date (2006-01-02), nil when there is none.
	DueOn *string `json:"dueOn"`
	// OpenCount and ClosedCount are issues only, pull requests left out.
	OpenCount   int    `json:"openCount"`
	ClosedCount int    `json:"closedCount"`
	URL         string `json:"url"`
}

// DueDate is the calendar date of a forge's due time, read in the offset the
// forge sent it with: converting it first can move it a day. Nil for no date.
func DueDate(due *time.Time) *string {
	if due == nil || due.IsZero() {
		return nil
	}
	day := due.Format(time.DateOnly)

	return &day
}

// RateLimit matches components.schemas.RateLimit — the forge API's own
// request budget for the credential the last refresh used. Only some
// forges expose this (GitHub does, Forgejo doesn't by default), so it's
// always a pointer: nil means "this forge doesn't report one," not "the
// budget is zero."
type RateLimit struct {
	Limit     int       `json:"limit"`
	Remaining int       `json:"remaining"`
	ResetsAt  time.Time `json:"resetsAt"`
	// Cost is the actual point price GitHub charged the call that
	// populated this value — GraphQL-specific (#440): REST's own budget
	// is a plain per-request count with no separate cost concept, so
	// RateLimitREST's own RateLimit never sets this, and it stays at its
	// zero value there rather than a fabricated 1.
	Cost int `json:"cost,omitempty"`
}

// ForgeErrorKind classifies why a forge is unreachable, or why a write to
// it was rejected, into a small, coarse set of actionable categories.
// Matches components.schemas.ForgeErrorKind. Empty string is the zero
// value: "nothing to classify," only ever meaningful alongside a
// non-empty ForgeHealth.Error.
type ForgeErrorKind string

// A forge failure only needs to tell the user one of a handful of things
// to do about it — retry, check a token, check a URL, wait out a rate
// limit — so this stays as coarse as MergeStatus does, rather than
// chasing every status code a forge can return.
const (
	ForgeErrorUnreachable ForgeErrorKind = "unreachable"
	// ForgeErrorUpstream is the forge answering with a 5xx (a gateway
	// timeout on a heavy query, say). It did answer, so it is not
	// ForgeErrorUnreachable, which is for requests that got no response.
	ForgeErrorUpstream     ForgeErrorKind = "upstream_error"
	ForgeErrorUnauthorized ForgeErrorKind = "unauthorized"
	ForgeErrorNotFound     ForgeErrorKind = "not_found"
	ForgeErrorRateLimited  ForgeErrorKind = "rate_limited"
	// ForgeErrorConflict is only ever returned from a pull-request write —
	// the forge reports the PR itself isn't currently mergeable, either a
	// real conflict or a state that changed since the dashboard's last
	// refresh.
	ForgeErrorConflict ForgeErrorKind = "conflict"
	// ForgeErrorSigninExpired is a read that needs the connected user's
	// sign-in and had no usable token: the person must sign in again.
	// Nothing was asked of the forge, so it is not ForgeErrorUnauthorized.
	ForgeErrorSigninExpired ForgeErrorKind = "signin_expired"
	ForgeErrorUnknown       ForgeErrorKind = "unknown"
)

// forgeErrorDetails maps each ForgeErrorKind to a plain-language sentence
// safe to show behind the forge-health panel's "Show details" disclosure —
// the counterpart to ForgeHealth.svelte's ERROR_HEADLINES map, one level more
// detailed but never the raw wire-format error text (#360: a real
// incident showed a raw "github: graphql: API rate limit exceeded for
// user ID 511318" string there, internal phrasing including a numeric
// account ID nobody outside this codebase should see).
var forgeErrorDetails = map[ForgeErrorKind]string{
	ForgeErrorUnreachable:   "The forge didn't respond, or the connection to it failed.",
	ForgeErrorUpstream:      "The forge answered, but with a server error. It should recover on its own.",
	ForgeErrorUnauthorized:  "The saved credential was rejected — it may be missing, expired, or revoked.",
	ForgeErrorNotFound:      "The configured instance URL doesn't match anything reachable.",
	ForgeErrorRateLimited:   "This account's request budget with the forge is used up for now.",
	ForgeErrorConflict:      "The forge reported the change is no longer possible as requested.",
	ForgeErrorSigninExpired: "The sign-in with the forge has expired or was revoked. Sign in again.",
}

// HumanizeForgeError returns forgeErrorDetails' sentence for kind, or a
// generic fallback for ForgeErrorUnknown and any kind this map hasn't
// been taught yet — never the underlying error's own text. The real
// error is still logged server-side by each source (GenericSource.Fetch,
// and the GitHub client's unreachableResult) for
// whoever operates this instance; it just never reaches a client.
func HumanizeForgeError(kind ForgeErrorKind) string {
	if msg, ok := forgeErrorDetails[kind]; ok {
		return msg
	}

	return "An unexpected error occurred talking to the forge."
}

// ForgeCause matches components.schemas.ForgeHealth.cause.
type ForgeCause string

const (
	// ForgeCauseStarting means the rows are the saved ones, no fetch has
	// answered in time since the start, and fewer than ForgeFailureThreshold
	// passes in a row have missed.
	ForgeCauseStarting ForgeCause = "starting"
	// ForgeCauseSlow means the forge has not answered yet and is not counted
	// as down: a read still running after a person's refresh stopped waiting
	// (#5059), or a missed pass whose last good rows are held.
	ForgeCauseSlow ForgeCause = "slow"
)

// FetchPath matches components.schemas.ForgeFailure.path.
type FetchPath string

const (
	// FetchPathError is a read that ended in a failure.
	FetchPathError FetchPath = "error"
	// FetchPathDeadline is a read given up on at the scheduled deadline.
	FetchPathDeadline FetchPath = "deadline"
	// FetchPathSkipped is a pass that did not ask, because an earlier read was
	// still running past that deadline.
	FetchPathSkipped FetchPath = "skipped"
)

// ForgeFailure matches components.schemas.ForgeFailure: the facts about a
// forge's last failed or missed refresh (#4977).
type ForgeFailure struct {
	Path FetchPath `json:"path"`
	// At is when the failure or miss was recorded.
	At time.Time `json:"at"`
	// Consecutive is how many refreshes in a row have failed or missed.
	Consecutive int `json:"consecutive"`
	// LastReadAt is about when the forge's rows were last read (lastGood, as
	// for StaleSince), nil for a forge never read.
	LastReadAt *time.Time `json:"lastReadAt,omitempty"`
	// Request is what was being asked.
	Request FailedRequest `json:"request"`
	// Fault is how a request that got no response came to none, omitted when
	// there was a response or none of the words fits. Never error text.
	Fault Fault `json:"fault,omitempty"`
}

// StartingReason matches components.schemas.ForgeHealth.startingReason.
type StartingReason string

const (
	// StartingServerStart means the server has just started and has not heard
	// from the forge yet.
	StartingServerStart StartingReason = "server_start"
	// StartingReconnect means the server kept running and is reading the forge
	// again, after a forge was connected or its settings changed.
	StartingReconnect StartingReason = "reconnect"
)

// ForgeHealth matches components.schemas.ForgeHealth.
type ForgeHealth struct {
	Forge     Forge          `json:"forge"`
	Reachable bool           `json:"reachable"`
	Error     string         `json:"error,omitempty"`
	ErrorKind ForgeErrorKind `json:"errorKind,omitempty"`
	// UpstreamStatus is the 5xx the forge answered with when ErrorKind is
	// ForgeErrorUpstream, and absent otherwise.
	UpstreamStatus int `json:"upstreamStatus,omitempty"`
	RepoCount      int `json:"repoCount"`
	// Starting is set while the rows shown for this forge are the ones the
	// last run saved and no fetch has answered in time since this start. The
	// forge has not been heard from, so it is neither reachable nor in error,
	// even past a fetch deadline. The first fetch that answers in time
	// replaces this entry; ForgeFailureThreshold passes in a row with no
	// answer end it as unreachable.
	Starting bool `json:"starting,omitempty"`
	// StartingReason says why the forge has not been heard from, set only with
	// Starting. The client words it.
	StartingReason StartingReason `json:"startingReason,omitempty"`
	// Cause says why the rows are not from the latest read while the forge is
	// not down: ForgeCauseStarting with Starting, or ForgeCauseSlow when the
	// forge has not answered yet and its last good rows are held (#4998). The
	// client words it.
	Cause ForgeCause `json:"cause,omitempty"`
	// RowsReadAt is about when the held rows were read (lastGood, as for
	// StaleSince), set only while Cause is ForgeCauseSlow. It is not StaleSince: the forge is still reachable, so
	// nothing locks on it.
	RowsReadAt *time.Time `json:"rowsReadAt,omitempty"`
	// StaleSince is set when this refresh failed and the pull requests,
	// issues and repos shown for the forge are the last good ones, fetched
	// at this time (#922). Absent when the data is current, and for a forge
	// that has never fetched successfully, which has nothing to show.
	StaleSince *time.Time `json:"staleSince,omitempty"`
	// StaleRepoCount is how many of the forge's repos still show an earlier
	// answer, and FreshestReadAt when anything of it last read fine: the newer
	// of StaleSince and the last scoped read of a whole repo. Both are set only
	// while StaleSince is and at least one repo is old (#4977), so a forge that
	// last answered with no repos has neither. FreshestReadAt later than
	// StaleSince does not make any repo current unless StaleRepoCount is below
	// the repo count. Worked out from the repos by freshness.
	StaleRepoCount int        `json:"staleRepoCount,omitempty"`
	FreshestReadAt *time.Time `json:"freshestReadAt,omitempty"`
	// RefreshHeldUntil is when background refreshes of this forge stop being
	// held back at the budget reserve (#6350): the reset of the last budget
	// holding them. Absent when none is held. Only leftAtReserve sets it, on the
	// pass it holds; a health taken from an earlier snapshot never carries it,
	// and a pass that reads the forge replaces the health without it.
	RefreshHeldUntil *time.Time `json:"refreshHeldUntil,omitempty"`
	// Failure is how the last refresh that asked or missed this forge failed,
	// held rows included. Only a full read that answers removes it, so a forge
	// made current by webhooks keeps it.
	Failure *ForgeFailure `json:"failure,omitempty"`
	// RateLimitGraphQL and RateLimitREST are two independent budgets
	// (#361) — GitHub tracks REST and GraphQL as separate 5000/hour
	// allowances, so a client spending both (this codebase's GitHub
	// client does: the main query is GraphQL, checkWebhooks and every
	// write action are REST) has two numbers to report, not one. Nil
	// independently: a forge that only ever makes REST calls (Forgejo,
	// through GenericSource) never populates RateLimitGraphQL at all,
	// and RateLimitREST stays nil on a poll that made no REST calls
	// (no webhook path configured).
	//
	// Server-side only: the API sends them as RateLimits.
	RateLimitGraphQL *RateLimit `json:"-"`
	RateLimitREST    *RateLimit `json:"-"`
	// RateLimits is the same two budgets as a named list. It is never set by
	// hand: MarshalJSON fills it from the two fields above, and it is what
	// the API sends.
	RateLimits []RateLimitBudget `json:"rateLimits,omitempty"`
	// Blocks is what this forge's credential can't do, whether or not a pull
	// request is on the board. It carries the same dependabot_unavailable
	// block as the Dependabot actions, from the credential and not from
	// whether the forge answered. Omitted when empty.
	Blocks []Blocked `json:"blocks,omitempty"`
	// DependabotCommandsBlocked, when non-empty, is why a "@dependabot"
	// comment sent through this forge's credential would be refused
	// (#666): Dependabot ignores GitHub Apps. Server-side only: it reaches
	// the page as the dependabot_unavailable block on each action.
	DependabotCommandsBlocked string `json:"-"`
	// RerunChecksBlocked, when non-empty, is why this forge can't rerun
	// checks: a Forgejo older than version 17 has no route for it.
	// Server-side only: it reaches the page as the rerun_unsupported block
	// on each action.
	RerunChecksBlocked string `json:"-"`
	// ProviderStatus is what the forge's own status page reports, set only
	// while the forge is unreachable and the page names an incident on
	// something the dashboard uses (#3633). Absent otherwise.
	ProviderStatus *ProviderStatus `json:"providerStatus,omitempty"`
	// FailedInstallations names the GitHub App installations that did not
	// answer while the forge did (#4586). Their rows are the last good ones.
	FailedInstallations []FailedInstallation `json:"failedInstallations,omitempty"`
	// Capabilities is what this forge can do, filled in when a response is
	// built (WithCapabilities), so no refresh path has to set it.
	Capabilities ForgeCapabilities `json:"capabilities"`
	// ActionLock is which actions can't run, and why; absent when none are.
	// Filled in when a response is built (WithActionLocks).
	ActionLock *ActionLock `json:"actionLock,omitempty"`
	// rowsHeld marks rows kept from an earlier read because this one failed,
	// while the forge is still shown as it was (holdUpstreamError).
	rowsHeld bool
	// heldBy is the error the failed read ended in, for what a queued action
	// says when it gives up on held rows.
	heldBy ForgeErrorKind
}

// NeverRead reports a forge whose first read is still to be answered: it is
// not down, and its lack of rows says nothing about what it holds.
func (h ForgeHealth) NeverRead() bool {
	return h.Cause == ForgeCauseSlow && h.RowsReadAt == nil
}

// FailedInstallation matches components.schemas.FailedInstallation.
type FailedInstallation struct {
	InstallationID int64          `json:"installationId"`
	Account        string         `json:"account,omitempty"`
	ErrorKind      ForgeErrorKind `json:"errorKind"`
}

// ProviderStatus matches components.schemas.ProviderStatus: facts from a
// forge's status page. The client decides the wording.
type ProviderStatus struct {
	// Indicator is the page's overall level: none, minor, major or critical.
	Indicator string `json:"indicator"`
	// Components are the affected parts the dashboard uses, as the page names them.
	Components []string `json:"components,omitempty"`
	// Incidents are the titles of the open incidents on those parts.
	Incidents []string `json:"incidents,omitempty"`
}

// ProviderStatusSource is a Source that can ask its forge's status page. The
// Aggregator asks only after the forge failed, never while it works.
type ProviderStatusSource interface {
	ProviderStatus(ctx context.Context) *ProviderStatus
}

// ClientError carries a ForgeErrorKind classification alongside the
// underlying error, the same "structured data alongside a message
// string" shape internal/github's own apiError.rateLimit already uses —
// promoted to this package because GenericSource.Fetch, which builds
// ForgeHealth for any ForgeClient-driven forge, can't see an unexported
// type in the client package that produced the error.
type ClientError struct {
	Kind ForgeErrorKind
	Err  error
	// RateLimit is the budget the failing response reported, when it
	// reported one. Lets a write's caller say when a rate limit clears.
	RateLimit *RateLimit
	// PermissionMessage, when set on an Unauthorized error, replaces the
	// generic "check your token" refusal text with one that names what the
	// connection is missing (a GitHub App has no token to check).
	PermissionMessage string
	// UpstreamStatus is the HTTP status the forge answered with when that
	// status was its own failure (5xx), and zero otherwise. A forge's own
	// "Server Error" says nothing a person can act on, so a refusal reads
	// this to tell them to try again instead of repeating the forge's words.
	UpstreamStatus int
	// RequestID is the forge's identifier for the failing request, when it
	// sent one (GitHub's X-GitHub-Request-Id). It is what the forge's support
	// asks for, so it goes in the log and the error report.
	RequestID string
	// Partial, set on a refused rerun that had already restarted some jobs,
	// says which went and which didn't, so a refusal doesn't read as though
	// nothing happened.
	Partial string
	// ConflictNamed is set on a refused update or merge whose answer named a
	// merge conflict itself (Forgejo's git output), not just a 409. It is the
	// proof a row needs to show the conflict as confirmed.
	ConflictNamed bool
	// MayHaveRestarted is set with Partial when a job may be running although
	// the forge gave no clear answer, so the refusal doesn't tell the person to
	// try again as though nothing had started.
	MayHaveRestarted bool
	// Fault is how a request that got no response came to none, read from the
	// transport error before it was turned into text (#4977).
	Fault Fault
	// UnreadableReply is set when the forge answered with a success status and
	// a body that could not be read. Whether it did what was asked is unknown,
	// so it is never read as a refusal.
	UnreadableReply bool
	// TokenNotRenewed is set when the request was never sent because the
	// user's token could not be renewed, whatever Kind says about why. Nothing
	// was asked of the forge, so background work tries again (#7192).
	TokenNotRenewed bool
}

// ForgeFailed reports whether the forge answered with a 5xx: its own failure,
// not a refusal of this request, so asking again can succeed.
func (e *ClientError) ForgeFailed() bool {
	return e.UpstreamStatus >= 500 && e.UpstreamStatus < 600
}

func (e *ClientError) Error() string {
	return e.Err.Error()
}

func (e *ClientError) Unwrap() error {
	return e.Err
}

// Visibility is who can see a repository on its forge. Matches
// components.schemas.RepoStatus.visibility.
type Visibility string

// The visibilities a forge can state for a repository.
const (
	VisibilityPublic   Visibility = "public"
	VisibilityPrivate  Visibility = "private"
	VisibilityInternal Visibility = "internal"
)

// Repo names one tracked repository, independent of whether it currently
// has any open pull request or issue — RepoCount alone can only answer
// "how many," and some consumers (webhook-coverage reporting) need
// "which," including a repo with nothing open at all right now. Matches
// components.schemas.Repo.
type Repo struct {
	// ReadStamp is the Source's mark of what the repo looked like when this
	// refresh's rows were read, saved with them. Server-side only.
	ReadStamp RepoStamp `json:"-"`
	Forge     Forge     `json:"forge"`
	FullName  string    `json:"fullName"`
	// URL is the repo's own page on its forge, for linking out — GitHub's
	// is always github.com/<fullName> (this app has no GitHub Enterprise
	// support to point elsewhere); Forgejo's comes straight from the
	// forge's own API response, since the instance URL isn't otherwise
	// tracked per repo.
	URL string `json:"url"`
	// LogoURL is the repository's own logo, only when it has one: a GitHub
	// repository's custom social preview image, or a Forgejo repository's
	// own avatar. Empty otherwise, never the generated card GitHub shows
	// for a repository with none and never the owner's avatar. Always an
	// https URL, passed through unchanged.
	LogoURL string `json:"logoUrl,omitempty"`
	// Visibility is who can see the repository, as the forge states it:
	// GitHub's own visibility, or Forgejo's private and internal flags.
	// Empty when the forge did not say, never a guessed public.
	Visibility Visibility `json:"visibility,omitempty"`
	// Stars and Forks are how many the forge counts, from its repository
	// listing or a delivery. Neither is work: nothing filters or notifies on them.
	Stars int `json:"stars,omitempty"`
	Forks int `json:"forks,omitempty"`
	// HasWebhook is a live signal from the Source itself — the forge's
	// own webhook list, matched against this app's expected URL — not
	// the settings.Store delivery table. False here doesn't mean "no
	// webhook confirmed at all": the API layer ORs this with the
	// delivery-based signal, since a Source with no webhook path
	// configured, or whose live check failed, always reports false.
	HasWebhook bool `json:"hasWebhook"`
	// CanManageWebhooks reports whether the signed-in user's own
	// permission on this repo is enough to list/create its webhooks —
	// GitHub requires ADMIN specifically (WRITE/MAINTAIN can push but
	// still 404 on GET .../hooks, indistinguishable from the repo not
	// existing, by GitHub's own design); Forgejo's equivalent is
	// Permissions.Admin. This is a point-in-time
	// snapshot from the same listing call HasWebhook comes from — a
	// permission change since the last refresh can still make a
	// following EnsureWebhook call fail despite this having said true.
	CanManageWebhooks bool `json:"canManageWebhooks"`
	// WebhookLockedByConnection is set alongside a false CanManageWebhooks
	// when the credential itself is the limit, not the signed-in user's
	// role: a GitHub App installation has no role of its own, so a repo it
	// can't list hooks on is missing the App's Webhooks permission (or the
	// repo isn't in the installation). The page uses it to say what to
	// grant instead of telling the user to ask an owner. Only GitHub sets it.
	WebhookLockedByConnection bool `json:"webhookLockedByConnection,omitempty"`
	// StaleSince is set when this refresh could not fetch some of the repo's
	// pull requests or issues, and the ones shown are the last good ones,
	// fetched at this time (#1194). Absent when the repo's data is current.
	StaleSince *time.Time `json:"staleSince,omitempty"`
	// FailingSince is when the repo's fetch first failed, kept while it keeps
	// failing. StaleSince is older: it is when the shown rows were fetched.
	// The refresh schedule reads it, and the repo list shows it. It is not
	// saved, so after a restart the clock starts again.
	// A row rebuilt from another must carry it over.
	FailingSince *time.Time `json:"-"`
	// pullsUnread marks a repo whose pull requests the last read of the forge
	// could not fetch, so any on show are older and none says nothing.
	pullsUnread bool
	// missedOutage marks a read older than a failure that was not unknown.
	missedOutage bool
}

// PullsUnread reports a repo whose pull requests the last read of the forge
// could not fetch.
func (r Repo) PullsUnread() bool { return r.pullsUnread }

// ReadSinceFailure reports a repo with no stale mark whose read no outage has
// followed.
func (r Repo) ReadSinceFailure() bool {
	return r.StaleSince == nil && !r.missedOutage
}

// Snapshot matches components.schemas.Dashboard — the whole body
// GET /api/v1/dashboard answers with.
type Snapshot struct {
	GeneratedAt  time.Time     `json:"generatedAt"`
	Forges       []ForgeHealth `json:"forges"`
	PullRequests []PullRequest `json:"pullRequests"`
	Issues       []Issue       `json:"issues"`
	Repos        []Repo        `json:"repos"`
	// MainBranches is the CI status of every tracked repo's default branch
	// (#1224), one row per repo, served by GET /api/v1/main-branches.
	MainBranches []MainBranch `json:"mainBranches"`
	// SecretAlertsRevision moves when a delivery says a secret alert changed,
	// so a stream can say so. The alerts themselves are never in a Snapshot.
	SecretAlertsRevision uint64 `json:"-"`
	// Publication numbers a publish to subscribers, the same for each of them,
	// so what is built from one snapshot can be shared between streams. Zero is
	// a snapshot that was read, not published.
	Publication uint64 `json:"-"`
}

// PartlyRead reports whether forge did not fully answer, so a repository
// missing from the snapshot may still be followed, and nothing stored about it
// should be dropped.
func (s Snapshot) PartlyRead(forge Forge) bool {
	return slices.ContainsFunc(s.Forges, func(h ForgeHealth) bool {
		return h.Forge == forge && (!h.Reachable || h.Starting || len(h.FailedInstallations) > 0)
	})
}

// newEmptySnapshot never has nil slices: the API contract promises arrays,
// not null, even before the first successful refresh.
func newEmptySnapshot() Snapshot {
	return Snapshot{
		Forges:       []ForgeHealth{},
		PullRequests: []PullRequest{},
		Issues:       []Issue{},
		Repos:        []Repo{},
		MainBranches: []MainBranch{},
	}
}

// AutoMergeHolder names who performs an enabled auto-merge.
type AutoMergeHolder string

const (
	// AutoMergeHeldByDashboard means this app holds a stored intent and merges.
	AutoMergeHeldByDashboard AutoMergeHolder = "dashboard"
	// AutoMergeHeldByForge means the forge itself scheduled the merge (Forgejo's
	// scheduled merge, GitHub's auto-merge).
	AutoMergeHeldByForge AutoMergeHolder = "forge"
)

// RunFacts is what a forge reported about one workflow run attempt, in the
// same words a job's status and conclusion use. The server works nothing out
// from them; the page decides what to show. CompletedAt is nil where the forge
// has no such time (GitHub reports a run's start and last update only).
type RunFacts struct {
	Status      CheckStatus
	Conclusion  CheckConclusion
	StartedAt   *time.Time
	CompletedAt *time.Time
}
