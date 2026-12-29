package github

import (
	"context"
	"errors"
	"fmt"
	"log/slog"
	"maps"
	"net/http"
	"net/url"
	"slices"
	"sync"
	"time"

	"github.com/alrayyes/forge-dashboard/internal/dashboard"
	ghsdk "github.com/google/go-github/v75/github"
)

// requiredContextsTTL is how long a branch's required contexts are reused.
// Protection rules change rarely; this keeps a busy refresh from asking for
// them on every poll.
const requiredContextsTTL = 5 * time.Minute

// partialContextsTTL is how long a set a failed lookup left partial is reused.
// Short, so a lookup that was only flaky is retried soon; long enough that a
// repo whose protection can't be read (no admin scope) isn't asked about for
// every blocked pull request on every poll.
const partialContextsTTL = time.Minute

// requiredChecks remembers what the "required check hasn't reported yet" rule
// has learned (#1311), so a refresh doesn't repeat the same lookups.
type requiredChecks struct {
	mu sync.Mutex
	// complete holds head commits whose required contexts have all reported,
	// each with the branch whose contexts judged it.
	// A commit's checks mostly move forward, so the answer is kept. A rerun on
	// the same commit adds a queued run it doesn't see; GitHub's own rollup goes
	// PENDING for that, so this is best effort for the window where it lags.
	complete map[string]string
	// contexts is each "owner/name@base" branch's required contexts.
	contexts map[string]requiredContexts
	// rulesEpoch counts the rule deliveries that dropped the contexts. A read
	// notes it before it asks the forge and stores its answer only if it is
	// unchanged, so a delivery that lands mid-read isn't undone by the old answer.
	rulesEpoch uint64
	// held is each head commit's answer to "has a run awaiting approval", kept
	// for heldRunsTTL so a pull request that stays blocked isn't asked every poll.
	held map[string]heldAnswer
	// reviews is each run's waiting deployments, kept for heldRunsTTL.
	reviews map[int64]keptReview
	// dropped is when a delivery last dropped each commit's answers, so that a
	// read begun before isn't kept.
	dropped map[string]time.Time
	// reposDropped is the same for a repository's waits, by lower-case name.
	reposDropped map[string]time.Time
	// approved is what was approved of each run from here, for heldRunsTTL.
	approved map[int64]approvedRun
}

// heldRunsTTL is how long a head commit's held-run answer is reused. Short,
// because approving the runs changes it.
const heldRunsTTL = time.Minute

// heldAnswer is one lookup's result. unknown marks a lookup that failed: the
// pill reads it as "not held" so a token that can't read Actions isn't asked
// again for every pull request, but the panel doesn't trust it and asks again,
// so a transient error never hides a held run (#1966).
type heldAnswer struct {
	held    bool
	unknown bool
	fetched time.Time
	// runURL is the page of the newest held run, when the lookup listed the
	// runs (the panel's and the branch's do; the pull request pill's reads
	// only a count). A branch row links it (#2024).
	runURL string
	// forgotten marks no answer at all, only that a delivery dropped one.
	forgotten bool
	// since orders writes: when the answer's read began, or when the delivery
	// dropped it. A read that began earlier is older and isn't stored (#7099).
	since time.Time
	// checks are the head commit's held workflows and failed the ones whose run
	// ended in startup_failure, which created no jobs. Both come from the one
	// workflow-runs read (#3305).
	checks []dashboard.Check
	failed []dashboard.Check
	// waiting are the runs GitHub calls waiting.
	waiting []waitingRun
	// names are the workflow names of all the runs listed.
	names map[int64]string
	// started is when each listed run was created.
	started map[int64]time.Time
}

func (r *requiredChecks) cachedHeld(sha string) (heldAnswer, bool) {
	r.mu.Lock()
	defer r.mu.Unlock()
	a, found := r.held[sha]
	if !found || a.forgotten || time.Since(a.fetched) > heldRunsTTL {
		return heldAnswer{}, false
	}

	return a, true
}

// storeRuns remembers a read that began at began.
func (r *requiredChecks) storeRuns(sha string, answer heldAnswer, began time.Time) {
	answer.fetched = time.Now()
	if len(answer.checks) > 0 {
		answer.runURL = answer.checks[0].URL
	}
	r.storeAnswer(sha, answer, began)
}

// storeUnknownHeld remembers that the lookup failed.
func (r *requiredChecks) storeUnknownHeld(sha string, began time.Time) {
	r.storeAnswer(sha, heldAnswer{unknown: true, fetched: time.Now()}, began)
}

// storeAnswer keeps answer, unless the entry is newer than its read: a delivery
// has dropped it since, or a later read has already answered.
func (r *requiredChecks) storeAnswer(sha string, answer heldAnswer, began time.Time) {
	r.mu.Lock()
	defer r.mu.Unlock()
	if a, found := r.held[sha]; found && a.since.After(began) {
		return
	}
	answer.since = began
	r.putHeld(sha, answer)
}

// putHeld writes one entry and drops the expired ones. The caller holds r.mu.
func (r *requiredChecks) putHeld(sha string, answer heldAnswer) {
	if r.held == nil {
		r.held = map[string]heldAnswer{}
	}
	for k, a := range r.held {
		if time.Since(a.fetched) > heldRunsTTL {
			delete(r.held, k)
		}
	}
	r.held[sha] = answer
}

type requiredContexts struct {
	names map[string]bool
	// answered is false when a lookup failed, so names may be partial. Such a
	// set is reused only briefly, and never decides a commit is complete.
	answered bool
	fetched  time.Time
	// stale marks a set to be read again, held only in case that read fails.
	stale bool
}

// missingRequiredCheck is one pull request GitHub blocks while its rollup says
// SUCCESS, or it has no check at all, so a required check may not have started.
type missingRequiredCheck struct {
	prIndex int
	owner   string
	name    string
	base    string
	headOid string
	// onlyChecksCanBlock is true when nothing GitHub reports on the pull request
	// explains BLOCKED but a required check: it has passing checks, isn't a
	// draft and no review is outstanding. It is the fallback for a repo whose
	// required contexts can't be read. With no check at all it stays false,
	// since a repo may have no CI, and would then read pending for good.
	onlyChecksCanBlock bool
}

// requiredCheckCandidate reports whether a pull request needs the lookup:
// GitHub's rollup counts only contexts that exist, so SUCCESS beside BLOCKED
// can mean a required check that hasn't started (#1311). Just after a push
// there may be no check yet, and so no rollup (#5108). CLEAN means every
// required check passed already.
func requiredCheckCandidate(ci dashboard.CIStatus, mergeState string) bool {
	return (ci == dashboard.CISuccess || ci == dashboard.CINone) && mergeState == "BLOCKED"
}

// appendUnreported adds the last pull request in prs to candidates when it
// needs the lookup.
func appendUnreported(candidates []missingRequiredCheck, prs []dashboard.PullRequest, owner, name string, p graphqlPullRequest) []missingRequiredCheck {
	idx := len(prs) - 1
	if !requiredCheckCandidate(prs[idx].CI, p.MergeStateStatus) {
		return candidates
	}

	return append(candidates, missingRequiredCheck{
		prIndex: idx,
		owner:   owner,
		name:    name,
		base:    p.BaseRefName,
		headOid: p.HeadRefOid,

		onlyChecksCanBlock: prs[idx].CI == dashboard.CISuccess && onlyChecksCanBlock(p),
	})
}

// onlyChecksCanBlock reports whether a blocked pull request has no other
// visible reason to be blocked: it isn't a draft and its review decision isn't
// asking for a review or changes. Conflicts and a stale branch are other merge
// states, not BLOCKED. What it can't see (a merge queue, code owners with no
// decision, unresolved conversations) it gets wrong, in the pending direction.
func onlyChecksCanBlock(p graphqlPullRequest) bool {
	if p.IsDraft {
		return false
	}
	if p.ReviewDecision == nil {
		return true
	}

	return *p.ReviewDecision != "REVIEW_REQUIRED" && *p.ReviewDecision != "CHANGES_REQUESTED"
}

// errPageCap is a list the settle step stopped reading at maxReportedPages. What
// it read is a prefix, so neither "reported" nor "missing" can be told from it.
var errPageCap = errors.New("github: page cap reached")

// requiredVerdict is what the required-check lookup could conclude.
type requiredVerdict int

const (
	// verdictKeepRollup: nothing to compare (a readable branch that requires
	// nothing) or the evidence failed to load (rate limit, 5xx). GitHub's
	// rollup stands.
	verdictKeepRollup requiredVerdict = iota
	// verdictMissing: a required context hasn't reported.
	verdictMissing
	// verdictComplete: every required context reported and every place that can
	// require one was read, so the answer holds for good.
	verdictComplete
	// verdictUnreadable: the required contexts couldn't be read in full (no
	// admin scope), so "nothing missing" can't be trusted.
	verdictUnreadable
)

// settleUnreportedRequiredChecks turns CI to pending for every candidate whose
// base branch requires a context the head commit hasn't reported. When the
// required contexts can't be read (no admin scope) and nothing else explains
// the block, the pull request reads pending too: the one thing left that can
// block it is a required check. That guess is never remembered as complete, so
// the next refresh asks again. A lookup that failed leaves the rollup's answer
// standing, like the other secondary calls.
func (c *Client) settleUnreportedRequiredChecks(ctx context.Context, prs []dashboard.PullRequest, candidates []missingRequiredCheck) {
	for _, cand := range candidates {
		if c.stillComplete(ctx, cand) {
			continue
		}
		// Noted before the contexts are read, so a rule delivery at any point
		// until the mark keeps this answer from being remembered (#6585).
		epoch := c.requiredChecks.epoch()
		verdict, missing := c.hasUnreportedRequired(ctx, cand)
		switch verdict {
		case verdictMissing:
			c.settleUnreported(ctx, prs, cand, missing)
		case verdictUnreadable:
			if cand.onlyChecksCanBlock {
				c.settleUnreported(ctx, prs, cand, nil)
			}
		case verdictComplete:
			c.requiredChecks.markComplete(cand.headOid, cand.branchKey(), epoch)
		case verdictKeepRollup:
		}
	}
}

// stillComplete reports a commit already known to have every required check.
// After a click the branch's contexts are read first, and storing a new one
// drops the mark, so unchanged rules cost no lookup of the commit.
func (c *Client) stillComplete(ctx context.Context, cand missingRequiredCheck) bool {
	if !c.requiredChecks.isComplete(cand.headOid) {
		return false
	}
	if !c.requiredChecks.contextsStale(cand.branchKey()) {
		return true
	}
	c.requiredContextNames(ctx, cand)

	return c.requiredChecks.isComplete(cand.headOid)
}

func (m missingRequiredCheck) branchKey() string { return m.owner + "/" + m.name + "@" + m.base }

// settleUnreported reads a required check that hasn't reported as pending,
// unless workflow runs held for approval are why: those finished as
// action_required and create no check runs, so nothing is coming until a
// maintainer approves them (#1929). It then reads like any other held run
// (#1280): failing, and awaiting approval. A workflow run that ended in
// startup_failure is the other reason nothing is coming: it created no jobs,
// so it reads as failing, with the run counted as failed (#3305).
func (c *Client) settleUnreported(ctx context.Context, prs []dashboard.PullRequest, cand missingRequiredCheck, missing []string) {
	runs := c.headWorkflowRuns(ctx, cand.owner, cand.name, cand.headOid, true)
	switch {
	case runs.held:
		prs[cand.prIndex].CI = dashboard.CIFailure
		prs[cand.prIndex].AwaitingWorkflowApproval = true
		prs[cand.prIndex].RunAwaitingApproval = dashboard.ApprovalWaitWaiting
		prs[cand.prIndex].FailingOnlyForApproval = true
	case len(runs.failed) > 0:
		prs[cand.prIndex].CI = dashboard.CIFailure
		prs[cand.prIndex].Checks.Failed += len(runs.failed)
	default:
		prs[cand.prIndex].CI = dashboard.CIPending
		prs[cand.prIndex].PendingChecks = missing
		if runs.unknown {
			// Held runs create no check run, so the rollup's "not_waiting" said nothing
			// about them, and the read that could tell failed.
			prs[cand.prIndex].RunAwaitingApproval = dashboard.ApprovalWaitUnknown
		}
	}
}

// hasUnreportedRequired judges the head commit's required contexts. A missing
// context is missing whatever else failed to load, but "nothing missing" holds
// only when both places that can require a check (branch protection and
// rulesets) answered, since the one that didn't might name another.
func (c *Client) hasUnreportedRequired(ctx context.Context, cand missingRequiredCheck) (requiredVerdict, []string) {
	required, answered := c.requiredContextNames(ctx, cand)
	if len(required) == 0 {
		if answered {
			return verdictKeepRollup, nil
		}

		return verdictUnreadable, nil
	}
	reported, err := c.reportedContexts(ctx, cand.owner, cand.name, cand.headOid)
	if errors.Is(err, errPageCap) {
		// Unknown, like a lookup that failed: the rollup stands and the commit
		// is never marked complete.
		return verdictKeepRollup, nil
	}
	if err != nil {
		slog.Warn("github required-check lookup failed", "forge", dashboard.ForgeGitHub, "error", err)

		return verdictKeepRollup, nil
	}
	var missing []string
	for name := range required {
		if !reported[name] {
			missing = append(missing, name)
		}
	}
	if len(missing) > 0 {
		slices.Sort(missing)

		return verdictMissing, missing
	}
	if answered {
		return verdictComplete, nil
	}

	return verdictUnreadable, nil
}

// getBranch reads one branch. It is built by hand because go-github's
// GetBranch skips the client's own error handling and timeout, so a refusal
// would read as an unreachable forge and a stalled endpoint would hold the
// caller for as long as its context lasts.
func (c *Client) getBranch(ctx context.Context, owner, name, branch string) (*ghsdk.Branch, *ghsdk.Response, error) {
	var found ghsdk.Branch
	req, err := c.restClient.NewRequest(http.MethodGet,
		fmt.Sprintf("repos/%s/%s/branches/%s", owner, name, url.PathEscape(branch)), nil)
	if err != nil {
		return nil, nil, err //nolint:wrapcheck // restError reads the SDK's typed errors
	}
	resp, err := c.restClient.Do(ctx, req, &found)
	if err != nil {
		return nil, resp, err //nolint:wrapcheck // restError reads the SDK's typed errors
	}

	return &found, resp, nil
}

// branchSummaryContexts adds the classic protection's required contexts as the
// branch itself lists them, which needs only read access to the repo, and
// reports whether it answered, or failed in a way that may pass. The protection
// endpoint needs admin.
func (c *Client) branchSummaryContexts(ctx context.Context, owner, name, base string, required map[string]bool) (known, failed bool) {
	path := fmt.Sprintf("/repos/%s/%s/branches/%s", owner, name, base)
	slog.Debug("github request", "method", http.MethodGet, "url", path)
	branch, resp, err := c.getBranch(ctx, owner, name, base)
	if err != nil {
		slog.Debug("github branch unreadable, required stays unknown", "repo", owner+"/"+name, "branch", base,
			"error", c.restError(ctx, http.MethodGet, path, resp, err))

		return false, !definitive(err)
	}
	c.recordRESTSuccess(ctx, http.MethodGet, path, resp)
	protection := branch.GetProtection()
	if protection == nil {
		return false, false
	}
	// With the rule off, GitHub lists no context here.
	if checks := protection.RequiredStatusChecks; checks != nil && checks.Contexts != nil {
		for _, contextName := range *checks.Contexts {
			required[contextName] = true
		}
	}

	return true, false
}

// reportedContexts is every context the head commit has reported a result for:
// check runs and commit statuses both. A run that is queued or in progress, or
// a status still pending, has not reported yet: GitHub's rollup can read SUCCESS
// for a moment after a push while the required jobs are still waiting (#1311).
// The list returns the latest run of each name, so a rerun is judged by its own
// state. A required context can be either (an Actions job,
// or codecov/patch beside it). listChecksForSHA isn't used: it may skip the
// status read, or keep only the check runs when that read fails, which would
// call a reported status missing here.
func (c *Client) reportedContexts(ctx context.Context, owner, name, sha string) (map[string]bool, error) {
	reported := map[string]bool{}
	if err := c.addReportedRuns(ctx, owner, name, sha, reported); err != nil {
		return nil, err
	}
	if err := c.addReportedStatuses(ctx, owner, name, sha, reported); err != nil {
		return nil, err
	}

	return reported, nil
}

// addReportedRuns marks a check name as reported when every run of that name on
// the commit has completed. Two workflows can have a job of the same name, and
// the one still queued must not be hidden by the one that finished.
func (c *Client) addReportedRuns(ctx context.Context, owner, name, sha string, reported map[string]bool) error {
	unfinished := map[string]bool{}
	runsPath := fmt.Sprintf("/repos/%s/%s/commits/%s/check-runs", owner, name, sha)
	runOpts := &ghsdk.ListCheckRunsOptions{}
	runOpts.PerPage = perPage
	for pages := 0; ; pages++ {
		if pages == maxReportedPages {
			return c.pageCapReached(owner, name, sha, runsPath)
		}
		slog.Debug("github request", "method", http.MethodGet, "url", runsPath, "page", runOpts.Page)
		runs, resp, err := c.restClient.Checks.ListCheckRunsForRef(ctx, owner, name, sha, runOpts)
		if err != nil {
			return asClientError(c.restError(ctx, http.MethodGet, runsPath, resp, err))
		}
		c.recordRESTSuccess(ctx, http.MethodGet, runsPath, resp)
		for _, r := range runs.CheckRuns {
			if r.GetStatus() != "completed" {
				unfinished[r.GetName()] = true

				continue
			}
			reported[r.GetName()] = true
		}
		if resp.NextPage == 0 {
			for n := range unfinished {
				delete(reported, n)
			}

			return nil
		}
		runOpts.Page = resp.NextPage
	}
}

// pageCapReached logs, at debug, which commit and endpoint ran past
// maxReportedPages, and returns the error that makes the answer unknown. It
// logs only what the caller knows: no token, no response text.
func (c *Client) pageCapReached(owner, name, sha, path string) error {
	c.logger().Debug("github page cap reached, required checks stay unknown",
		"repo", owner+"/"+name, "sha", sha, "url", path, "maxPages", maxReportedPages)

	return errPageCap
}

// addReportedStatuses marks every commit status that has left pending as
// reported.
func (c *Client) addReportedStatuses(ctx context.Context, owner, name, sha string, reported map[string]bool) error {
	statusPath := fmt.Sprintf("/repos/%s/%s/commits/%s/status", owner, name, sha)
	opts := &ghsdk.ListOptions{PerPage: perPage}
	for pages := 0; ; pages++ {
		if pages == maxReportedPages {
			return c.pageCapReached(owner, name, sha, statusPath)
		}
		slog.Debug("github request", "method", http.MethodGet, "url", statusPath, "page", opts.Page)
		combined, resp, err := c.restClient.Repositories.GetCombinedStatus(ctx, owner, name, sha, opts)
		if err != nil {
			return asClientError(c.restError(ctx, http.MethodGet, statusPath, resp, err))
		}
		c.recordRESTSuccess(ctx, http.MethodGet, statusPath, resp)
		for _, s := range combined.Statuses {
			if s.GetState() != "pending" {
				reported[s.GetContext()] = true
			}
		}
		if resp.NextPage == 0 {
			return nil
		}
		opts.Page = resp.NextPage
	}
}

// requiredContextNames is the base branch's required contexts, from branch
// protection and active rulesets, and whether both lookups answered. A partial
// set is cached too, but only for partialContextsTTL, and answered stays false
// so it never marks a commit complete; a set that nothing could read (no admin
// scope) is empty, which sends the settle step to that fallback.
func (c *Client) requiredContextNames(ctx context.Context, cand missingRequiredCheck) (names map[string]bool, answered bool) {
	return c.requiredContextSet(ctx, cand.owner, cand.name, cand.base)
}

// requiredContextSet is requiredContextNames for a branch by name, and the one
// read the checks panel shares with the settle step (#6581). The returned map
// is the cache's own: a caller reads it and never writes it.
func (c *Client) requiredContextSet(ctx context.Context, owner, name, base string) (names map[string]bool, answered bool) {
	key := owner + "/" + name + "@" + base
	if cached, answered, ok := c.requiredChecks.cachedContexts(key); ok {
		return cached, answered
	}
	epoch := c.requiredChecks.epoch()
	names = map[string]bool{}
	protKnown, protFailed := c.protectionContexts(ctx, owner, name, base, names)
	rulesKnown, rulesFailed := c.rulesetContexts(ctx, owner, name, base, names)
	answered = protKnown && rulesKnown
	if protFailed || rulesFailed {
		if kept, keptAnswered, ok := c.requiredChecks.keepContexts(key); ok {
			return kept, keptAnswered
		}
	}
	// The store says whether this answer is the first unreadable one since the
	// branch was last read in full, so the warning is decided under the same
	// lock as the store: once until it can be read again (#1387). Without the
	// required contexts the settle step falls back to merge state and review
	// decision (onlyChecksCanBlock). A repo that is readable and simply requires
	// no checks is not worth a warning.
	if c.requiredChecks.storeContexts(key, names, answered, epoch) {
		slog.Warn("github required checks unreadable",
			"forge", dashboard.ForgeGitHub, "repo", owner+"/"+name, "base", base,
			"protectionRead", protKnown, "rulesetsRead", rulesKnown, "contexts", len(names))
	}

	return names, answered
}

func (r *requiredChecks) isComplete(sha string) bool {
	r.mu.Lock()
	defer r.mu.Unlock()
	_, ok := r.complete[sha]

	return ok
}

// markComplete remembers a commit's required contexts all reported, unless a
// rule delivery arrived since epoch was noted: a new rule may ask for more.
func (r *requiredChecks) markComplete(sha, key string, epoch uint64) {
	r.mu.Lock()
	defer r.mu.Unlock()
	if epoch != r.rulesEpoch {
		return
	}
	if r.complete == nil {
		r.complete = map[string]string{}
	}
	r.complete[sha] = key
}

func (r *requiredChecks) cachedContexts(key string) (names map[string]bool, answered, ok bool) {
	r.mu.Lock()
	defer r.mu.Unlock()
	entry, found := r.contexts[key]
	if !found || entry.stale || entry.expired() {
		return nil, false, false
	}

	return entry.names, entry.answered, true
}

func (e requiredContexts) expired() bool {
	ttl := requiredContextsTTL
	if !e.answered {
		ttl = partialContextsTTL
	}

	return time.Since(e.fetched) > ttl
}

// expireRules makes every branch's contexts be read again, keeping them for a
// read that fails. It starts a new epoch, so a read already running isn't
// stored as the answer to the click.
func (r *requiredChecks) expireRules() {
	r.mu.Lock()
	defer r.mu.Unlock()
	r.rulesEpoch++
	for key, entry := range r.contexts {
		entry.stale = true
		r.contexts[key] = entry
	}
}

func (r *requiredChecks) contextsStale(key string) bool {
	r.mu.Lock()
	defer r.mu.Unlock()

	return r.contexts[key].stale
}

// keepContexts is for a read that failed: the set still held for key goes back
// in use, without a longer life.
func (r *requiredChecks) keepContexts(key string) (names map[string]bool, answered, ok bool) {
	r.mu.Lock()
	defer r.mu.Unlock()
	entry, found := r.contexts[key]
	if !found || entry.expired() {
		return nil, false, false
	}
	entry.stale = false
	r.contexts[key] = entry

	return entry.names, entry.answered, true
}

func (r *requiredChecks) epoch() uint64 {
	r.mu.Lock()
	defer r.mu.Unlock()

	return r.rulesEpoch
}

// storeContexts remembers a branch's required contexts and reports whether this
// answer is unreadable and the previous one, if any, was not: the first
// unreadable answer since the branch was last read in full. An answer read
// before the latest rule delivery (epoch is older) is not stored, and says
// nothing new, so the next read asks again (#6585).
func (r *requiredChecks) storeContexts(key string, names map[string]bool, answered bool, epoch uint64) (newlyUnreadable bool) {
	r.mu.Lock()
	defer r.mu.Unlock()
	if epoch != r.rulesEpoch {
		return false
	}
	if r.contexts == nil {
		r.contexts = map[string]requiredContexts{}
	}
	previous, had := r.contexts[key]
	r.contexts[key] = requiredContexts{names: names, answered: answered, fetched: time.Now()}
	// A context the branch didn't name before may be one its complete commits
	// never reported.
	for name := range names {
		if had && !previous.names[name] {
			maps.DeleteFunc(r.complete, func(_, branch string) bool { return branch == key })

			break
		}
	}

	return !answered && (!had || previous.answered)
}
