package dashboard

import (
	"context"
	"log/slog"
	"strings"
	"time"

	"github.com/alrayyes/forge-dashboard/internal/apistats"
)

// QueuedActionStore is what an Aggregator needs to run the actions a user
// queued for the reset (#756): their queue, a way to save an outcome, the
// settings a Renovate rebase uses. settings.Store satisfies it. Defined here,
// in the consuming package.
type QueuedActionStore interface {
	QueuedActions(ctx context.Context) ([]QueuedAction, error)
	UpdateQueuedAction(ctx context.Context, q QueuedAction) (bool, error)
	PruneQueuedActions(ctx context.Context, cutoff time.Time) error
	RenovateRebaseLabel(ctx context.Context) (string, error)
	RenovateAuthors(ctx context.Context) ([]string, error)
}

// QueuedActionScoper is optionally implemented by a QueuedActionStore that can
// narrow itself to the instances of the self-hosted forges one Aggregator talks
// to, so a runner for a replaced instance leaves the new one's queue alone.
type QueuedActionScoper interface {
	QueuedActionsScopedTo(instances map[string]string) QueuedActionStore
}

// scopeQueuedActions narrows store to the instances of the self-hosted sources,
// when it can be.
func scopeQueuedActions(store QueuedActionStore, sources []Source) QueuedActionStore {
	scoper, ok := store.(QueuedActionScoper)
	instances := instancesOf(sources)
	if !ok || len(instances) == 0 {
		return store
	}

	return scoper.QueuedActionsScopedTo(instances)
}

// queuedActionsConfig is nil on an Aggregator that never called
// EnableQueuedActions.
type queuedActionsConfig struct {
	store QueuedActionStore
	// wake tells RunQueuedActions the queue changed, so it plans again.
	wake chan struct{}
}

const (
	// queuedFinishedKeep is how long a final outcome stays listed, so a client
	// that wasn't looking can still show it.
	queuedFinishedKeep = 24 * time.Hour
	// queuedUnreachableRetry is how long a forge that doesn't answer at the
	// reset is left before the next try, and queuedUnreachableGiveUp how long
	// after the action first came due the server keeps trying before it records
	// a failure.
	queuedUnreachableRetry  = 5 * time.Minute
	queuedUnreachableGiveUp = time.Hour
	// queuedForgeUnanswered and queuedRepoUnread are what a given-up action
	// says never came.
	queuedForgeUnanswered = "The forge didn't answer. Try again in a moment."
	queuedForgeFailed     = "The forge answered with an error. Try again in a moment."
	queuedRepoUnread      = "The repository couldn't be read. Try again in a moment."
	// queuedMinWait keeps the scheduler from spinning when the store can't
	// save an item that is due.
	queuedMinWait = time.Second
)

// WithQueuedActionBuffer sets how long past a reset the server waits before it
// runs a queued action. It defaults to backoffBuffer, the same pad the refresh
// back-off uses, so the forge has rolled its counter over.
func WithQueuedActionBuffer(d time.Duration) AggregatorOption {
	return func(a *Aggregator) { a.queuedBuffer = d }
}

// EnableQueuedActions turns on running the actions queued for a forge's
// rate-limit reset. Nothing else is ever run from the queue.
func (a *Aggregator) EnableQueuedActions(store QueuedActionStore) {
	a.queued = &queuedActionsConfig{store: store, wake: make(chan struct{}, 1)}
}

// QueuedActionsChanged tells the scheduler the queue changed, and subscribers
// to read it again, since a queued action rides next to the snapshot and not
// in it.
func (a *Aggregator) QueuedActionsChanged() {
	if a.queued != nil {
		select {
		case a.queued.wake <- struct{}{}:
		default:
		}
	}
	a.notifyCurrent()
}

// RunQueuedActions is the scheduler: it sleeps until the earliest queued
// action's reset and then runs what is due, until ctx ends. It reads the queue
// from the store every time, so a restart loses nothing and a cancel or a new
// item is seen at the next wake-up.
func (a *Aggregator) RunQueuedActions(ctx context.Context) {
	cfg := a.queued
	if cfg == nil {
		return
	}

	for {
		timer := time.NewTimer(a.untilNextQueued(ctx))
		select {
		case <-ctx.Done():
			timer.Stop()

			return
		case <-cfg.wake:
			timer.Stop()
		case <-timer.C:
		}
		if ctx.Err() != nil {
			return
		}
		a.ProcessQueuedActions(ctx)
	}
}

// untilNextQueued is how long until the earliest waiting action is due, at
// least queuedMinWait. With nothing waiting it is a long time: only a wake-up
// matters then.
func (a *Aggregator) untilNextQueued(ctx context.Context) time.Duration {
	items, err := a.queued.store.QueuedActions(ctx)
	if err != nil {
		slog.Warn("queued actions: could not load the queue", "error", err)

		return time.Minute
	}
	wait := 24 * time.Hour
	now := a.now()
	for _, q := range items {
		if q.Status == QueuedWaiting {
			wait = min(wait, q.RunAt.Add(a.queuedBuffer).Sub(now))
		}
	}

	return max(wait, queuedMinWait)
}

// ProcessQueuedActions runs every queued action whose reset has passed. It
// reads the board fresh first (the refresh skips a forge until its reset, so
// this is the first real read), then decides each action against what the
// forge shows now, runs it only if it still applies, and records the outcome.
func (a *Aggregator) ProcessQueuedActions(ctx context.Context) {
	ctx = apistats.WithKind(ctx, apistats.KindUserAction)
	cfg := a.queued
	if cfg == nil {
		return
	}
	items, err := cfg.store.QueuedActions(ctx)
	if err != nil {
		slog.Warn("queued actions: could not load the queue", "error", err)

		return
	}
	if err := cfg.store.PruneQueuedActions(ctx, a.now().Add(-queuedFinishedKeep)); err != nil {
		slog.Warn("queued actions: could not prune finished actions", "error", err)
	}
	if len(a.dueQueued(items)) == 0 {
		return
	}

	// Nobody is waiting on this read, so it is given as long as a scheduled
	// one: a forge slower than a person would wait for can still be decided on.
	a.Refresh(context.WithValue(ctx, unattendedKey{}, true))
	// Read the queue again: a cancel during the refresh must win.
	items, err = cfg.store.QueuedActions(ctx)
	if err != nil {
		slog.Warn("queued actions: could not load the queue", "error", err)

		return
	}
	run := queuedRun{snap: a.Get()}
	run.label, run.authors = a.loadRenovateSettings(ctx)
	for _, q := range a.dueQueued(items) {
		a.runQueued(ctx, run, q)
	}
	a.notifyCurrent()
}

// dueQueued is the waiting actions whose reset, and the buffer after it, has passed.
func (a *Aggregator) dueQueued(items []QueuedAction) []QueuedAction {
	now := a.now()
	var due []QueuedAction
	for _, q := range items {
		if q.Status == QueuedWaiting && !now.Before(q.RunAt.Add(a.queuedBuffer)) {
			due = append(due, q)
		}
	}

	return due
}

func (a *Aggregator) loadRenovateSettings(ctx context.Context) (string, []string) {
	cfg := a.queued
	label, err := cfg.store.RenovateRebaseLabel(ctx)
	if err != nil {
		slog.Warn("queued actions: could not load the renovate rebase label", "error", err)
	}
	authors, err := cfg.store.RenovateAuthors(ctx)
	if err != nil {
		slog.Warn("queued actions: could not load renovate authors", "error", err)
	}

	return label, authors
}

// queuedRun is what one pass of ProcessQueuedActions decides with.
type queuedRun struct {
	snap    Snapshot
	label   string
	authors []string
}

// runQueued decides one due action and records the result. The order is the
// safety argument: a forge still limited, down or slow is waited out, as are
// rows that are not from this read, a pull request that is gone or changed is
// skipped with the reason, and only a pull request that still needs the action
// gets it.
func (a *Aggregator) runQueued(ctx context.Context, run queuedRun, q QueuedAction) {
	now := a.now()
	if until, limited := RateLimitedUntil(run.snap, q.Forge, now); limited {
		a.rescheduleQueued(ctx, q, until, postponedRateLimited)

		return
	}
	health, known := healthOf(run.snap, q.Forge)
	if !known || a.sourceFor(q.Forge) == nil {
		a.finishQueued(ctx, q, QueuedSkipped, ActionPermission, "No credentials for this forge are saved any more, so nothing was run.")

		return
	}
	// A slow forge's rows, and those kept over a failed read, are from an
	// earlier one. Its actions stay open to a person; this runs with nobody
	// looking, and a skip is final.
	if ClaimOf(ClaimState, health, true).State != ClaimConfirmed || health.Cause == ForgeCauseSlow || health.rowsHeld {
		gaveUp, why := queuedForgeUnanswered, "unanswered"
		if health.heldBy == ForgeErrorUpstream || health.ErrorKind == ForgeErrorUpstream {
			gaveUp, why = queuedForgeFailed, "forge_error"
		}
		a.retryQueued(ctx, q, gaveUp, why)

		return
	}
	if !QueueableAction(q.Action) {
		a.finishQueued(ctx, q, QueuedFailed, ActionNotMergeable, "This action can't be queued.")

		return
	}

	if repoUnread(run.snap, health, q) {
		a.retryQueued(ctx, q, queuedRepoUnread, "repo_unread")

		return
	}

	pr, found := findPR(run.snap, q)
	if !found {
		a.finishQueued(ctx, q, QueuedSkipped, ActionNotOpen, "Already merged or closed.")

		return
	}
	if code, message := queuedSkipReason(q, pr, run.authors); code != "" {
		a.finishQueued(ctx, q, QueuedSkipped, code, message)

		return
	}

	a.performQueued(ctx, run, q)
}

// queuedSkipReason says why a queued action no longer applies to pr, or
// returns an empty code when it still does. These are the re-checks the
// ticket asks for: caught up, conflicting, already asked for, no longer
// offered.
func queuedSkipReason(q QueuedAction, pr PullRequest, renovateAuthors []string) (ActionCode, string) {
	bot := q.Action != ActionUpdateBranch
	switch {
	case !pr.Behind && bot:
		return ActionAlreadyUpToDate, "The pull request is no longer behind, so the bot already rebased it."
	case !pr.Behind:
		return ActionAlreadyUpToDate, "Already up to date with the base branch."
	case q.Action == ActionUpdateBranch && conflictKnown(pr):
		return ActionConflict, "Conflicts need fixing by hand. Resolve them on the forge."
	case bot && pr.BotRequest != nil, !bot && pr.UpdateRequest != nil,
		q.Action == ActionRenovateRebase && pr.RenovateRebaseRequested:
		return ActionAlreadyRequested, "This was already requested on the pull request."
	}

	for _, offered := range AllowedActions(pr, renovateAuthors) {
		if offered.Action != q.Action {
			continue
		}
		if offered.Blocked != nil {
			return offered.Blocked.Code, offered.Blocked.Message
		}

		return "", ""
	}

	return ActionNotMergeable, "This action no longer applies to the pull request."
}

// performQueued makes the one forge call the action stands for, the same call
// the button makes, and records what came of it.
func (a *Aggregator) performQueued(ctx context.Context, run queuedRun, q QueuedAction) {
	owner, name, _ := strings.Cut(q.Repo, "/")
	var err error
	var refusedAs PullRequestAction
	alreadyRequested := false
	var outcome RenovateRebaseOutcome

	switch q.Action {
	case ActionUpdateBranch:
		refusedAs = PullRequestActionUpdateBranch
		updater := a.branchUpdaterFor(q.Forge)
		if updater == nil {
			a.finishQueued(ctx, q, QueuedFailed, ActionUnknown, "This forge can't update pull request branches from here.")

			return
		}
		_, err = updater.UpdateBranch(ctx, owner, name, q.Number)
	case ActionDependabotRebase:
		refusedAs = PullRequestActionDependabot
		commenter := a.commenterFor(q.Forge)
		if commenter == nil {
			a.finishQueued(ctx, q, QueuedFailed, ActionUnknown, "This forge can't send Dependabot commands from here.")

			return
		}
		err = commenter.CommentPullRequest(ctx, owner, name, q.Number, DependabotRebaseComment)
	case ActionRenovateRebase:
		refusedAs = PullRequestActionRenovateRebase
		labeler := a.labelerFor(q.Forge)
		if labeler == nil {
			a.finishQueued(ctx, q, QueuedFailed, ActionUnknown, "This forge can't label pull requests from here.")

			return
		}
		outcome, err = RequestRenovateRebase(ctx, a.sourceFor(q.Forge), labeler, owner, name, q.Number, run.label)
		alreadyRequested = outcome == RenovateRebaseAlreadyRequested
	}

	if err != nil || !alreadyRequested {
		// A rebase already asked for wrote nothing.
		a.recordWrite(ctx, AutomationWrite{By: AutomationQueuedAction, Operation: string(refusedAs), Forge: q.Forge, Repo: q.Repo, Number: q.Number, Labeled: q.Action == ActionRenovateRebase && outcome == RenovateRebaseLabeled, Err: err})
	}

	switch {
	case err != nil:
		a.refusedQueued(ctx, q, refusedAs, err)
	case alreadyRequested:
		// The cancel this brings back is safe: AllowedActions withholds it once
		// Renovate is rebasing, which is the only state where a ticked box may
		// not be this request's.
		NoteRenovateRebase(a, q.Forge, q.Repo, q.Number, outcome)
		a.finishQueued(ctx, q, QueuedSkipped, ActionAlreadyRequested, "A Renovate rebase is already requested on this pull request.")
	default:
		a.recordQueuedRequest(q, outcome)
		a.finishQueued(ctx, q, QueuedDone, "", "")
	}
}

// recordQueuedRequest puts the request on the pull request, as a click would.
// outcome says how a Renovate rebase was asked for, which decides whether the
// board shows a ticked box with the request.
func (a *Aggregator) recordQueuedRequest(q QueuedAction, outcome RenovateRebaseOutcome) {
	switch q.Action {
	case ActionUpdateBranch:
		a.RecordUpdateRequest(q.Forge, q.Repo, q.Number)
	case ActionDependabotRebase:
		a.RecordBotRequest(q.Forge, q.Repo, q.Number, BotDependabot, BotRebase)
	case ActionRenovateRebase:
		NoteRenovateRebase(a, q.Forge, q.Repo, q.Number, outcome)
	}
}

// refusedQueued records a forge refusal with the structured code a click would
// have been answered with. A rate limit is the one refusal that is waited out.
func (a *Aggregator) refusedQueued(ctx context.Context, q QueuedAction, action PullRequestAction, err error) {
	refusal := ClassifyActionRefusalFor(action, err, nil)
	if refusal.Code == ActionRateLimited {
		next := a.now().Add(queuedUnreachableRetry)
		if refusal.ResetsAt != nil && refusal.ResetsAt.After(a.now()) {
			next = *refusal.ResetsAt
		}
		a.rescheduleQueued(ctx, q, next, postponedRateLimited)

		return
	}
	slog.Warn("queued action failed", "action", q.Action, "forge", q.Forge, "repo", q.Repo, "number", q.Number, "code", refusal.Code, "error", err)
	// A write that reached the forge is already recorded as one.
	if Sent(err) {
		a.saveQueued(ctx, q, QueuedFailed, refusal.Code, refusal.Message)

		return
	}
	a.finishQueued(ctx, q, QueuedFailed, refusal.Code, refusal.Message)
}

// repoUnread reports whether the latest read left out q's repository, so its
// pull request being unchanged or missing says nothing. A repo no installation
// listed while one of them failed may be that installation's.
func repoUnread(snap Snapshot, health ForgeHealth, q QueuedAction) bool {
	for _, r := range snap.Repos {
		if r.Forge == q.Forge && r.FullName == q.Repo {
			return r.pullsUnread
		}
	}

	return len(health.FailedInstallations) > 0
}

// retryQueued waits a few minutes for a read that didn't come at the reset, and
// gives up an hour after the action first came due, saying gaveUp.
func (a *Aggregator) retryQueued(ctx context.Context, q QueuedAction, gaveUp, why string) {
	now := a.now()
	if now.Sub(q.FirstDueAt) >= queuedUnreachableGiveUp {
		a.finishQueued(ctx, q, QueuedFailed, ActionUnknown, gaveUp)

		return
	}
	a.rescheduleQueued(ctx, q, now.Add(queuedUnreachableRetry), why)
}

// postponedRateLimited is why an action waits for the forge's next reset.
const postponedRateLimited = "rate_limited"

// rescheduleQueued keeps q waiting for a later time, why being a fixed word.
func (a *Aggregator) rescheduleQueued(ctx context.Context, q QueuedAction, runAt time.Time, why string) {
	q.RunAt = runAt.UTC()
	found, err := a.queued.store.UpdateQueuedAction(ctx, q)
	switch {
	case err != nil:
		slog.Warn("queued actions: could not reschedule", "id", q.ID, "error", err)
		a.recordQueuedDecision(ctx, q, DecisionNotRescheduled, why)
	case found:
		a.forgetQueued(q.ID, DecisionNotRescheduled)
		a.recordQueuedDecision(ctx, q, DecisionPostponed, why)
	}
}

func (a *Aggregator) recordQueuedDecision(ctx context.Context, q QueuedAction, outcome DecisionOutcome, reason string) {
	a.recordDecision(ctx, AutomationDecision{
		By: AutomationQueuedAction, Outcome: outcome, Forge: q.Forge, Repo: q.Repo, Number: q.Number,
		Action: q.Action, Reason: reason, Item: q.ID,
	})
}

// finishQueued saves the final outcome of an action, and records a skip or a
// failure that no write to the forge stands for.
func (a *Aggregator) finishQueued(ctx context.Context, q QueuedAction, status QueuedStatus, code ActionCode, message string) {
	if !a.saveQueued(ctx, q, status, code, message) {
		return
	}
	switch status { //nolint:exhaustive // the other outcomes are writes
	case QueuedSkipped:
		a.recordQueuedDecision(ctx, q, DecisionSkipped, string(code))
	case QueuedFailed:
		a.recordQueuedDecision(ctx, q, DecisionFailed, string(code))
	}
}

// saveQueued saves the final outcome, and says whether it did. An action
// cancelled meanwhile is not in the store any more, and stays gone.
func (a *Aggregator) saveQueued(ctx context.Context, q QueuedAction, status QueuedStatus, code ActionCode, message string) bool {
	at := a.now().UTC()
	q.Status, q.FinishedAt, q.Code, q.Message = status, &at, code, message
	found, err := a.queued.store.UpdateQueuedAction(ctx, q)
	if err != nil {
		slog.Warn("queued actions: could not record the outcome", "id", q.ID, "error", err)
		a.recordQueuedDecision(ctx, q, DecisionNotRecorded, string(code))

		return false
	}
	a.forgetQueued(q.ID)
	slog.Info("queued action finished", "found", found, "status", status, "action", q.Action, "forge", q.Forge, "repo", q.Repo, "number", q.Number, "code", code)

	return found
}

// sourceFor is the Source driving forge, or nil.
func (a *Aggregator) sourceFor(forge Forge) Source {
	for _, src := range a.sources {
		if src.Forge() == forge {
			return src
		}
	}

	return nil
}

// healthOf is forge's health in snap, without RefreshHeldUntil: that says
// what the pass that built snap held, so a health taken from an earlier
// snapshot must not repeat it. leftAtReserve is the only writer (#6350).
func healthOf(snap Snapshot, forge Forge) (ForgeHealth, bool) {
	for _, h := range snap.Forges {
		if h.Forge == forge {
			h.RefreshHeldUntil = nil

			return h, true
		}
	}

	return ForgeHealth{}, false
}

func findPR(snap Snapshot, q QueuedAction) (PullRequest, bool) {
	for _, pr := range snap.PullRequests {
		if pr.Forge == q.Forge && pr.Repo == q.Repo && pr.Number == q.Number {
			return pr, true
		}
	}

	return PullRequest{}, false
}
