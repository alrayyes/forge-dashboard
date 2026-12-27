package dashboard

import (
	"cmp"
	"context"
	"errors"
	"log/slog"
	"maps"
	"slices"
	"strconv"
	"strings"
	"sync"
	"time"

	"github.com/alrayyes/forge-dashboard/internal/apistats"
)

// AutoUpdateBranchLister reports what an Aggregator needs to decide
// which behind pull requests to auto-update (#365): the set
// of repos enabled for it. Defined here in the consuming package per
// go.md, rather than importing internal/settings' concrete *Store
// directly. settings.Store satisfies this today.
type AutoUpdateBranchLister interface {
	AutoUpdateBranchSetting(ctx context.Context) (RepoSetting, error)
	// PullRequestAutoUpdates reports the user's own choice for the pull
	// requests that have one, keyed forge/owner/repo#number (settings.AutoMergeKey):
	// true to update that pull request whatever its repo says, false to leave
	// it alone. A pull request without an entry follows its repo.
	PullRequestAutoUpdates(ctx context.Context) (map[string]bool, error)
	// ForgetPullRequestAutoUpdates deletes the choices named by their keys.
	ForgetPullRequestAutoUpdates(ctx context.Context, keys []string) error
	// RenovateRebaseLabel reports the user's configured Renovate rebase
	// label (Credentials.RenovateRebaseLabelOrDefault) — what a behind
	// Renovate pull request gets labeled with instead of the generic
	// UpdateBranch call (#541), mirroring the manual Renovate: Rebase
	// button.
	RenovateRebaseLabel(ctx context.Context) (string, error)
	// RenovateAuthors reports the logins the user has said are Renovate's
	// (Settings), so a Forgejo or GitLab Renovate account is recognised
	// (#1062).
	RenovateAuthors(ctx context.Context) ([]string, error)
}

// AutoUpdateBranchScoper is optionally implemented by an AutoUpdateBranchLister
// that can narrow itself to the instances one Aggregator talks to, keyed by
// forge, so a pass for an instance the user has since replaced neither reads nor
// forgets the choices saved on the new one. settings.Store satisfies it.
type AutoUpdateBranchScoper interface {
	AutoUpdateBranchScopedTo(instances map[string]string) AutoUpdateBranchLister
}

// scopeAutoUpdateBranch narrows lister to the instances of the self-hosted
// sources, when it can be.
func scopeAutoUpdateBranch(lister AutoUpdateBranchLister, sources []Source) AutoUpdateBranchLister {
	scoper, ok := lister.(AutoUpdateBranchScoper)
	instances := instancesOf(sources)
	if !ok || len(instances) == 0 {
		return lister
	}

	return scoper.AutoUpdateBranchScopedTo(instances)
}

// RebaseBotsLister reports the repos whose Dependabot and Renovate pull
// requests the pass rebases when they fall behind, whether or not the repo
// has auto-update on. It is optional: a lister that doesn't implement it
// leaves the pass as it was. settings.Store satisfies it.
type RebaseBotsLister interface {
	RebaseBotsSetting(ctx context.Context) (RepoSetting, error)
}

// autoUpdateBranchConfig holds what an Aggregator needs to run the
// post-refresh auto-update-branch hook — nil on an Aggregator that never
// called EnableAutoUpdateBranch, which is every one before #365 and
// every one Service builds with no AutoUpdateBranchLister configured.
type autoUpdateBranchConfig struct {
	lister AutoUpdateBranchLister

	// dependabotWatch holds, by key (see dependabotPRKey), every open
	// Dependabot pull request this hook has posted DependabotRebaseComment
	// on and is still waiting to see the outcome of, with the head it was
	// asked about — cleared once a new head's CI
	// resolves (success: the rebase held; failure: DependabotRecreateComment
	// gets posted) or it drops out of the snapshot entirely (closed/merged).
	// In-memory only: losing it on a process restart just means that one
	// pull request doesn't get auto-recreated, which the manual Dependabot:
	// Recreate button still covers — not worth a persisted table for (#540).
	dependabotWatchMu sync.Mutex
	dependabotWatch   map[string]string

	// dependabotAttempted holds every Dependabot pull request this hook has
	// already sent a rebase to and that hasn't yet stopped being Behind (or
	// left the snapshot). Unlike dependabotWatch it survives the recreate
	// that clears the watch: a rebase or recreate that worked clears Behind,
	// so a pull request still Behind means Dependabot refused (no push
	// access on the repo) and asking again can only loop (#660). Guarded by
	// dependabotWatchMu.
	dependabotAttempted map[string]struct{}

	// updateAttempts remembers the last generic UpdateBranch call per pull
	// request (#895), so a refused one isn't repeated on every refresh. A
	// refresh runs this hook several times a minute (a webhook, the CI poll,
	// every open tab asking for one), and production logged the same
	// conflicted pull request retried about every two seconds. Guarded by
	// updateMu.
	updateMu       sync.Mutex
	updateAttempts map[string]updateAttempt
}

// updateAttempt is one generic UpdateBranch call. It stands until the pull
// request changes (its UpdatedAt moves), the wait is up, or the pull request
// stops being behind.
type updateAttempt struct {
	updatedAt time.Time
	baseSHA   string
	at        time.Time
	wait      time.Duration
	failure   *AutoUpdateFailure
}

// AutoUpdateFailure is an automatic update the forge refused or that failed.
// It matches components.schemas.AutoUpdateFailure.
type AutoUpdateFailure struct {
	Code     ForgeErrorKind `json:"code"`
	Reason   string         `json:"reason"`
	FailedAt time.Time      `json:"failedAt"`
	// RetryAt is the earliest the pass tries again, sooner if the pull
	// request or its base branch moves.
	RetryAt time.Time `json:"retryAt"`
}

const (
	// refusedUpdateWait is how long a refusal the forge gave for good reason
	// (a conflict, nothing new on the base, a missing permission) stands
	// without the pull request changing.
	refusedUpdateWait = time.Hour
	// transientUpdateWait covers an update still in flight and any other
	// failure: a timeout or a rate limit may clear soon, so try again, but
	// not on every refresh.
	transientUpdateWait = 5 * time.Minute
)

// EnableAutoUpdateBranch turns on the hook that runs after every
// completed refresh: any pull request the snapshot reports Behind, on a
// repo lister currently reports enabled, gets brought up to date the same way
// a manual click would. A release-please pull request is the exception: only
// its own switch updates it, because release-please regenerates its branch and
// changelog together on every push to the base branch, and a repo-wide setting
// would risk fighting its next run. A Dependabot pull request gets
// DependabotRebaseComment instead of the generic UpdateBranch, mirroring the
// manual Dependabot: Rebase button, with a follow-up DependabotRecreateComment if that
// rebase leaves its CI failing (#540). A Renovate pull request instead
// gets lister's own configured rebase label added (AddLabel), mirroring
// the manual Renovate: Rebase button — Renovate has no recreate
// equivalent, so no watch state to track (#541). Both settings are
// queried fresh on every refresh, since this Aggregator's own dedicated
// enable/disable endpoints don't trigger a rebuild the way most other
// settings changes do.
func (a *Aggregator) EnableAutoUpdateBranch(lister AutoUpdateBranchLister) {
	a.autoUpdate = &autoUpdateBranchConfig{lister: lister, dependabotWatch: make(map[string]string), dependabotAttempted: make(map[string]struct{}), updateAttempts: make(map[string]updateAttempt)}
}

// runAutoUpdateBranch is the post-refresh hook itself — a no-op if
// EnableAutoUpdateBranch was never called. A lister failure is logged
// and otherwise ignored: the snapshot it has nothing to do with must
// still stand, the same resilience refreshOnce already gives one
// source's own failure.
func (a *Aggregator) runAutoUpdateBranch(ctx context.Context, snap Snapshot) {
	ctx = apistats.WithKind(ctx, apistats.KindUserAction)
	if a.autoUpdate == nil {
		return
	}

	a.reconcileDependabotRebaseWatch(ctx, snap)
	a.pruneDependabotAttempts(snap)
	a.pruneUpdateAttempts(snap)

	a.settleRepoDefaults(ctx, snap)

	setting, err := a.autoUpdate.lister.AutoUpdateBranchSetting(ctx)
	if err != nil {
		slog.Warn("auto-update-branch: could not load enabled repos", "error", err)

		return
	}
	// An unreadable list of per-pull-request choices degrades to the repo
	// setting alone, the same way a lister failure above degrades the pass.
	overrides, err := a.autoUpdate.lister.PullRequestAutoUpdates(ctx)
	if err != nil {
		slog.Warn("auto-update-branch: could not load pull request choices", "error", err)
		overrides = nil
	}
	enabled := setting.among(snap.PullRequests)
	rebaseBots := a.rebaseBotsSetting(ctx).LockedBy(snap.Forges).among(snap.PullRequests)
	renovateAuthors, err := a.autoUpdate.lister.RenovateAuthors(ctx)
	if err != nil {
		slog.Warn("auto-update-branch: could not load renovate authors", "error", err)

		return
	}
	prs, armedKnown := a.withAutoMergeIntents(ctx, snap.PullRequests)
	snap.PullRequests = prs
	// Without the armed list a choice auto-merge is keeping would look stale,
	// so none is dropped.
	a.forgetStaleAutoUpdateChoices(ctx, snap, enabled, onlyIf(armedKnown, overrides), botRebaseKeys(snap, rebaseBots, renovateAuthors), releaseKeys(snap))
	page := a.pageSetting(ctx)
	if nothingToAutoUpdate(page, enabled, rebaseBots, overrides, prs) {
		return
	}

	renovateLabel, err := a.autoUpdate.lister.RenovateRebaseLabel(ctx)
	if err != nil {
		slog.Warn("auto-update-branch: could not load renovate rebase label", "error", err)

		return
	}

	for _, pr := range snap.PullRequests {
		// A cancelled pass (#3034) stops here: the pull requests it hasn't
		// reached aren't attempted, so none takes a back-off for a call never made.
		if ctx.Err() != nil {
			return
		}
		// Nothing can be done with a draft (#791), and its branch is still
		// being worked on.
		// A queued one is left alone: a new commit takes it out of the queue.
		if !pr.Behind || pr.Draft || pr.queued() {
			continue
		}
		// Both leave a release-please pull request to its own switch.
		if !page.Covers(pr, renovateAuthors, snap.Forges) &&
			!autoUpdateWantedWithBots(pr, enabled, rebaseBots, overrides, renovateAuthors) {
			continue
		}

		a.updateBehindPR(ctx, pr, renovateLabel, renovateAuthors)
	}
}

// nothingToAutoUpdate is whether no switch at all asks for an update to any of
// prs, so a pass can stop before it reads anything else.
func nothingToAutoUpdate(page PageAutoUpdate, enabledRepos, rebaseBots map[string]struct{}, overrides map[string]bool, prs []PullRequest) bool {
	return !page.On() && len(enabledRepos) == 0 && len(overrides) == 0 && len(rebaseBots) == 0 &&
		!slices.ContainsFunc(prs, autoMergeNeedsUpdate)
}

// withAutoMergeIntents is prs with auto-merge marked on for the ones the
// dashboard merges itself, which the forge's own data doesn't say. prs is not
// written to. False means the armed list could not be read.
func (a *Aggregator) withAutoMergeIntents(ctx context.Context, prs []PullRequest) ([]PullRequest, bool) {
	if a.autoMerge == nil {
		return prs, true
	}
	armed, err := a.autoMerge.store.AutoMergeIntents(ctx)
	if err != nil {
		slog.Warn("auto-update-branch: could not load armed pull requests", "error", err)

		return prs, false
	}

	out := slices.Clone(prs)
	for i, pr := range out {
		if _, ok := armed[autoUpdateKey(pr.Forge, pr.Repo, pr.Number)]; ok && AppMergesArmed(pr.Forge) {
			on := true
			out[i].AutoMergeEnabled = &on
		}
	}

	return out, true
}

// onlyIf is choices when ok, else none.
func onlyIf(ok bool, choices map[string]bool) map[string]bool {
	if !ok {
		return nil
	}

	return choices
}

// rebaseBotsSetting loads which repos rebase bot pull requests: none when
// the lister doesn't offer it, and none, logged, when it fails, so the
// repo-level auto-update below still runs.
func (a *Aggregator) rebaseBotsSetting(ctx context.Context) RepoSetting {
	lister, ok := a.autoUpdate.lister.(RebaseBotsLister)
	if !ok {
		return RepoSetting{}
	}
	setting, err := lister.RebaseBotsSetting(ctx)
	if err != nil {
		slog.Warn("auto-update-branch: could not load rebase-bots repos", "error", err)

		return RepoSetting{}
	}

	return setting
}

// forgetStaleAutoUpdateChoices deletes the choices staleAutoUpdateChoices names,
// here because this is where the aggregator first sees a pull request gone: a
// close and reopen between two dashboard loads still drops the choice. A
// failure is logged and leaves the rows for the next pass.
func (a *Aggregator) forgetStaleAutoUpdateChoices(ctx context.Context, snap Snapshot, enabled map[string]struct{}, overrides map[string]bool, botRebased, releases map[string]struct{}) {
	stale := staleAutoUpdateChoices(snap, enabled, overrides, botRebased, releases)
	if len(stale) == 0 {
		return
	}
	if err := a.autoUpdate.lister.ForgetPullRequestAutoUpdates(ctx, stale); err != nil {
		slog.Warn("auto-update-branch: could not forget stale pull request choices", "error", err)
	}
}

// updateBehindPR brings pr up to date the way its author calls for: a
// Dependabot pull request gets DependabotRebaseComment, a Renovate one
// gets renovateLabel added, and anything else gets the generic
// UpdateBranch — runAutoUpdateBranch's own per-PR routing, split out only
// to keep that loop's own branching under gocyclo's threshold.
func (a *Aggregator) updateBehindPR(ctx context.Context, pr PullRequest, renovateLabel string, renovateAuthors []string) {
	if a.updateStillLanding(pr) {
		return
	}

	if isDependabotPR(pr) && !pr.EditedByOthers {
		a.rebaseDependabotPR(ctx, pr)

		return
	}

	if isRenovatePR(pr, renovateAuthors) {
		a.labelRenovatePR(ctx, pr, renovateLabel)

		return
	}

	updater := a.branchUpdaterFor(pr.Forge)
	if updater == nil {
		return
	}
	owner, name, ok := strings.Cut(pr.Repo, "/")
	if !ok {
		return
	}
	if !a.beginUpdate(pr) {
		return
	}
	_, err := updater.UpdateBranch(ctx, owner, name, pr.Number)
	a.recordWrite(ctx, AutomationWrite{By: AutomationAutoUpdateBranch, Operation: string(PullRequestActionUpdateBranch), Forge: pr.Forge, Repo: pr.Repo, Number: pr.Number, Err: err})
	if err != nil {
		a.failedUpdate(pr, err, workflowRefusalReason(ctx, updater, owner, name, pr.Number, err))
		a.republishUpdateFailure(pr)
		slog.Warn("auto-update-branch failed", "forge", pr.Forge, "repo", pr.Repo, "number", pr.Number, "error", err)

		return
	}
	if a.clearUpdate(pr) {
		a.republishUpdateFailure(pr)
	}
}

// workflowRefusalReason is the Update branch button's own sentence for a
// refusal that comes from the missing Workflows permission, or "" for any
// other failure. The pull request is read again only after a permission
// refusal, the one case that needs it.
func workflowRefusalReason(ctx context.Context, updater BranchUpdater, owner, name string, number int, updateErr error) string {
	if clientErr, ok := errors.AsType[*ClientError](updateErr); !ok || clientErr.Kind != ForgeErrorUnauthorized {
		return ""
	}
	reader, ok := updater.(PullRequestStateReader)
	if !ok {
		return ""
	}
	state, err := reader.ReadPullRequestState(ctx, owner, name, number)
	if err != nil {
		return ""
	}
	refusal, _ := refusalFromWorkflowChange(PullRequestActionUpdateBranch, updateErr, &state)

	return refusal.Message
}

// republishUpdateFailure tells subscribers that pr's failure changed: the pass
// runs after the snapshot it works from has already gone out.
func (a *Aggregator) republishUpdateFailure(pr PullRequest) {
	// A replaced aggregator's cancelled calls have nothing to tell anyone.
	if a.retired.Load() {
		return
	}
	a.amendPullRequest(pr.Forge, pr.Repo, pr.Number, func(*PullRequest, string) {})
}

// updateFailureOf is why the last automatic update of pr failed, or nil.
func (a *Aggregator) updateFailureOf(pr PullRequest) *AutoUpdateFailure {
	if a.autoUpdate == nil || !pr.Behind {
		return nil
	}
	a.autoUpdate.updateMu.Lock()
	defer a.autoUpdate.updateMu.Unlock()

	return a.autoUpdate.updateAttempts[dependabotPRKey(pr)].failure
}

// beginUpdate reports whether pr may be sent an UpdateBranch now, and
// records the attempt before the call so a concurrent run of this hook sees
// it. False while an earlier attempt stands: same pull request, same base,
// wait not up.
func (a *Aggregator) beginUpdate(pr PullRequest) bool {
	key := dependabotPRKey(pr)

	a.autoUpdate.updateMu.Lock()
	defer a.autoUpdate.updateMu.Unlock()

	prev, ok := a.autoUpdate.updateAttempts[key]
	// A base that moved can only lift a conflict, not a rate limit or a refused
	// credential.
	moved := prev.failure != nil && prev.failure.Code == ForgeErrorConflict && prev.baseSHA != pr.BaseSHA
	if ok && prev.updatedAt.Equal(pr.UpdatedAt) && !moved && time.Since(prev.at) < prev.wait {
		return false
	}
	// The last failure still holds until this call says otherwise.
	a.autoUpdate.updateAttempts[key] = updateAttempt{updatedAt: pr.UpdatedAt, baseSHA: pr.BaseSHA, at: time.Now(), wait: transientUpdateWait, failure: prev.failure}

	return true
}

// failedUpdate keeps why the update failed, and stretches the wait for a
// refusal the forge gave for good reason: retrying a conflict can't help until
// the pull request or its base changes, and a missing permission doesn't
// appear between two refreshes. reason, when set, replaces the general words.
func (a *Aggregator) failedUpdate(pr PullRequest, err error, reason string) {
	kind, sent := ForgeErrorUnknown, true
	if clientErr, ok := errors.AsType[*ClientError](err); ok {
		kind, sent = clientErr.Kind, !clientErr.TokenNotRenewed
	}

	key := dependabotPRKey(pr)
	a.autoUpdate.updateMu.Lock()
	defer a.autoUpdate.updateMu.Unlock()
	attempt, ok := a.autoUpdate.updateAttempts[key]
	if !ok {
		return
	}
	if sent && (kind == ForgeErrorConflict || kind == ForgeErrorUnauthorized) {
		attempt.wait = refusedUpdateWait
	}
	now := time.Now()
	attempt.failure = &AutoUpdateFailure{Code: kind, Reason: cmp.Or(reason, updateFailureReason(kind)), FailedAt: now, RetryAt: now.Add(attempt.wait)}
	a.autoUpdate.updateAttempts[key] = attempt
}

// updateFailureReason words a failure for the person waiting on the branch.
// The forge's own message stays in the log: it can name internals.
func updateFailureReason(kind ForgeErrorKind) string {
	switch kind { //nolint:exhaustive // every other kind is the same "didn't work" to the reader
	case ForgeErrorConflict:
		return "The forge refused to update the branch, usually because it conflicts with its base."
	case ForgeErrorUnauthorized:
		return "The connection to the forge isn't allowed to update this branch."
	case ForgeErrorSigninExpired:
		return HumanizeForgeError(kind)
	case ForgeErrorRateLimited:
		return "The forge's rate limit stopped the update."
	default:
		return "The update didn't go through."
	}
}

// clearUpdate drops the failure of a successful attempt, and keeps the attempt
// itself: the snapshot still says behind until the new head arrives, and a
// pass that runs in that gap would send a second call that fails because the
// branch is already up to date (#7521). The attempt goes once the pull
// request moves, the wait is up, or it stops being behind. True when it had a
// failure to drop.
func (a *Aggregator) clearUpdate(pr PullRequest) bool {
	key := dependabotPRKey(pr)
	a.autoUpdate.updateMu.Lock()
	defer a.autoUpdate.updateMu.Unlock()
	attempt, ok := a.autoUpdate.updateAttempts[key]
	if !ok {
		return false
	}
	failed := attempt.failure != nil
	attempt.failure = nil
	a.autoUpdate.updateAttempts[key] = attempt

	return failed
}

// pruneUpdateAttempts drops the record of every pull request that is no
// longer behind, or no longer in the snapshot.
func (a *Aggregator) pruneUpdateAttempts(snap Snapshot) {
	behind := make(map[string]struct{}, len(snap.PullRequests))
	for _, pr := range snap.PullRequests {
		if pr.Behind {
			behind[dependabotPRKey(pr)] = struct{}{}
		}
	}

	a.autoUpdate.updateMu.Lock()
	defer a.autoUpdate.updateMu.Unlock()
	for key := range a.autoUpdate.updateAttempts {
		if _, ok := behind[key]; !ok {
			delete(a.autoUpdate.updateAttempts, key)
		}
	}
}

// dependabotPRKey identifies pr for dependabotWatch — forge and repo alone
// aren't enough since a repo can have more than one open Dependabot PR.
func dependabotPRKey(pr PullRequest) string {
	return string(pr.Forge) + "/" + pr.Repo + "#" + strconv.Itoa(pr.Number)
}

// rebaseDependabotPR posts DependabotRebaseComment on pr and, only once that
// succeeds, starts watching it for reconcileDependabotRebaseWatch to follow
// up on. A comment failure is logged the same way UpdateBranch's own failure
// already is; the PR simply isn't watched, so a later refresh just retries
// the rebase rather than jumping straight to a recreate it never earned.
//
// A pull request already being watched is skipped entirely — confirmed
// live as a real incident (alrayyes/forgejo-time-sync#77): a rebase
// Dependabot silently refuses (no push access on the repo, replying
// "Sorry, only users with push access can use that command.") never
// clears Behind and never moves its CI, so runAutoUpdateBranch's own
// per-refresh loop kept finding the same still-behind pull request and
// asking again — 670 rebase comments over 4+ hours, one per
// webhook-triggered refresh, each Dependabot reply itself triggering
// another refresh. reconcileDependabotRebaseWatch (run earlier in the
// same refresh, see runAutoUpdateBranch) is the only thing that gets to
// decide what happens to a watched pull request next: escalate once its
// CI actually resolves, or leave it watched. Asking again here on every
// refresh while that's still pending bypasses that decision entirely.
func (a *Aggregator) rebaseDependabotPR(ctx context.Context, pr PullRequest) {
	if a.isDependabotWatched(dependabotPRKey(pr)) || a.wasDependabotAttempted(dependabotPRKey(pr)) {
		return
	}

	commenter := a.commenterFor(pr.Forge)
	if commenter == nil {
		return
	}
	owner, name, ok := strings.Cut(pr.Repo, "/")
	if !ok {
		return
	}
	err := commenter.CommentPullRequest(ctx, owner, name, pr.Number, DependabotRebaseComment)
	a.recordBotCommand(ctx, pr, "rebase", err)
	if err != nil {
		slog.Warn("auto-update-branch: dependabot rebase failed", "forge", pr.Forge, "repo", pr.Repo, "number", pr.Number, "error", err)

		return
	}

	a.autoUpdate.dependabotWatchMu.Lock()
	a.autoUpdate.dependabotWatch[dependabotPRKey(pr)] = pr.HeadSHA
	a.autoUpdate.dependabotAttempted[dependabotPRKey(pr)] = struct{}{}
	a.autoUpdate.dependabotWatchMu.Unlock()
}

// reconcileDependabotRebaseWatch resolves every pull request rebaseDependabotPR
// is currently watching, against snap's own view of it. Until Dependabot has
// pushed, the checks are the old head's and say nothing about the rebase, so
// an unmoved head is left watched. After that, CIFailure posts
// DependabotRecreateComment once and stops watching it, CISuccess just stops
// watching it (the rebase held, nothing further to do), and CIPending/CINone
// leaves it watched for the next refresh to check again. A pull request that
// dropped out of snap entirely (closed or merged since the rebase) also stops
// being watched, so a resolved PR doesn't sit in the map for the rest of the
// process's life. Runs unconditionally — ahead of the enabled-repos check —
// since a setting flipped off after the rebase already went out shouldn't
// leave a since-failed PR un-recreated.
func (a *Aggregator) reconcileDependabotRebaseWatch(ctx context.Context, snap Snapshot) {
	a.autoUpdate.dependabotWatchMu.Lock()
	if len(a.autoUpdate.dependabotWatch) == 0 {
		a.autoUpdate.dependabotWatchMu.Unlock()

		return
	}
	watched := maps.Clone(a.autoUpdate.dependabotWatch)
	a.autoUpdate.dependabotWatchMu.Unlock()

	byKey := make(map[string]PullRequest, len(snap.PullRequests))
	for _, pr := range snap.PullRequests {
		byKey[dependabotPRKey(pr)] = pr
	}

	for key, asked := range watched {
		pr, stillOpen := byKey[key]
		if !stillOpen {
			a.clearDependabotWatch(key)

			continue
		}

		switch {
		case asked != "" && (pr.HeadSHA == "" || pr.HeadSHA == asked):
		case IsFailingCI(pr):
			a.recreateDependabotPR(ctx, pr)
			a.clearDependabotWatch(key)
		case pr.CI == CISuccess:
			a.clearDependabotWatch(key)
		default:
			// Still waiting on this rebase's own CI run, or on a person to
			// approve a held workflow, which is not a failure to recreate
			// over: check again next refresh.
		}
	}
}

// pruneDependabotAttempts forgets every attempt whose pull request is no
// longer Behind or no longer in snap, so a later Behind is a fresh request.
func (a *Aggregator) pruneDependabotAttempts(snap Snapshot) {
	behind := make(map[string]struct{}, len(snap.PullRequests))
	for _, pr := range snap.PullRequests {
		if pr.Behind {
			behind[dependabotPRKey(pr)] = struct{}{}
		}
	}

	a.autoUpdate.dependabotWatchMu.Lock()
	defer a.autoUpdate.dependabotWatchMu.Unlock()
	for key := range a.autoUpdate.dependabotAttempted {
		if _, ok := behind[key]; !ok {
			delete(a.autoUpdate.dependabotAttempted, key)
		}
	}
}

// wasDependabotAttempted reports whether a rebase was already sent for key
// while it has stayed Behind.
func (a *Aggregator) wasDependabotAttempted(key string) bool {
	a.autoUpdate.dependabotWatchMu.Lock()
	defer a.autoUpdate.dependabotWatchMu.Unlock()
	_, ok := a.autoUpdate.dependabotAttempted[key]

	return ok
}

// clearDependabotWatch stops reconcileDependabotRebaseWatch tracking the
// pull request key identifies.
func (a *Aggregator) clearDependabotWatch(key string) {
	a.autoUpdate.dependabotWatchMu.Lock()
	delete(a.autoUpdate.dependabotWatch, key)
	a.autoUpdate.dependabotWatchMu.Unlock()
}

// isDependabotWatched reports whether key is currently being watched —
// rebaseDependabotPR's own guard against re-posting a rebase comment for
// a pull request reconcileDependabotRebaseWatch hasn't resolved yet.
func (a *Aggregator) isDependabotWatched(key string) bool {
	a.autoUpdate.dependabotWatchMu.Lock()
	defer a.autoUpdate.dependabotWatchMu.Unlock()
	_, ok := a.autoUpdate.dependabotWatch[key]

	return ok
}

// recreateDependabotPR posts DependabotRecreateComment on pr. A failure is
// logged the same way rebaseDependabotPR's own comment failure already is.
func (a *Aggregator) recreateDependabotPR(ctx context.Context, pr PullRequest) {
	commenter := a.commenterFor(pr.Forge)
	if commenter == nil {
		return
	}
	owner, name, ok := strings.Cut(pr.Repo, "/")
	if !ok {
		return
	}
	err := commenter.CommentPullRequest(ctx, owner, name, pr.Number, DependabotRecreateComment)
	a.recordBotCommand(ctx, pr, "recreate", err)
	if err != nil {
		slog.Warn("auto-update-branch: dependabot recreate failed", "forge", pr.Forge, "repo", pr.Repo, "number", pr.Number, "error", err)
	}
}

// recordBotCommand records a Dependabot command sent by the auto-update pass.
func (a *Aggregator) recordBotCommand(ctx context.Context, pr PullRequest, command string, err error) {
	a.recordWrite(ctx, AutomationWrite{By: AutomationAutoUpdateBranch, Operation: string(PullRequestActionDependabot), Forge: pr.Forge, Repo: pr.Repo, Number: pr.Number, Command: command, Err: err})
}

// labelRenovatePR adds label to pr — Renovate's own rebase/retry trigger,
// the same label the manual Renovate: Rebase button adds
// (RenovateRebaseLabelOrDefault), instead of the generic UpdateBranch call
// runAutoUpdateBranch uses for a plain pull request. A failure is logged
// the same way UpdateBranch's own failure already is; no crash, no PR left
// mid-update.
func (a *Aggregator) labelRenovatePR(ctx context.Context, pr PullRequest, label string) {
	labeler := a.labelerFor(pr.Forge)
	if labeler == nil {
		return
	}
	owner, name, ok := strings.Cut(pr.Repo, "/")
	if !ok {
		return
	}
	outcome, err := RequestRenovateRebase(ctx, labeler, labeler, owner, name, pr.Number, label)
	if err != nil || outcome != RenovateRebaseAlreadyRequested {
		a.recordWrite(ctx, AutomationWrite{By: AutomationAutoUpdateBranch, Operation: string(PullRequestActionRenovateRebase), Forge: pr.Forge, Repo: pr.Repo, Number: pr.Number, Labeled: outcome == RenovateRebaseLabeled, Err: err})
	}
	if err != nil {
		slog.Warn("auto-update-branch: renovate rebase label failed", "forge", pr.Forge, "repo", pr.Repo, "number", pr.Number, "label", label, "error", err)
	}
}

// commenterFor returns the configured Source driving forge, if it supports
// PullRequestCommenter — the same "just skip it" shape branchUpdaterFor uses.
func (a *Aggregator) commenterFor(forge Forge) PullRequestCommenter {
	for _, src := range a.sources {
		if src.Forge() != forge {
			continue
		}
		if DependabotCommandsBlockedReason(src) != "" {
			return nil
		}
		if c, ok := src.(PullRequestCommenter); ok {
			return c
		}

		return nil
	}

	return nil
}

// branchUpdaterFor returns the configured Source driving forge, if it
// supports BranchUpdater — nil for no matching Source, or one that
// doesn't, the same "just skip it" shape RefreshRepo's own lookup uses.
func (a *Aggregator) branchUpdaterFor(forge Forge) BranchUpdater {
	for _, src := range a.sources {
		if src.Forge() != forge {
			continue
		}
		if u, ok := src.(BranchUpdater); ok {
			return u
		}

		return nil
	}

	return nil
}

// labelerFor returns the configured Source driving forge, if it supports
// PullRequestLabeler — the same "just skip it" shape branchUpdaterFor uses.
func (a *Aggregator) labelerFor(forge Forge) PullRequestLabeler {
	for _, src := range a.sources {
		if src.Forge() != forge {
			continue
		}
		if l, ok := src.(PullRequestLabeler); ok {
			return l
		}

		return nil
	}

	return nil
}
