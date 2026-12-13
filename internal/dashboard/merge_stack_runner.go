package dashboard

import (
	"context"
	"errors"
	"fmt"
	"log/slog"
	"maps"
	"sync"
	"time"

	"github.com/alrayyes/forge-dashboard/internal/apistats"
)

// MergeStackJobStore is what an Aggregator needs to run merge-stack jobs: the
// jobs that are live, a way to save one, and the prune of the finished.
// settings.Store satisfies it. Defined here, in the consuming package.
type MergeStackJobStore interface {
	MergeStackStore
	LiveMergeStackJobs(ctx context.Context) ([]MergeStackJob, error)
	PruneMergeStackJobs(ctx context.Context, cutoff time.Time) error
}

// MergeStackJobScoper is optionally implemented by a MergeStackJobStore that
// can narrow itself to the instances of the self-hosted forges one Aggregator
// talks to, so a runner for a replaced instance leaves the new one's jobs alone.
type MergeStackJobScoper interface {
	MergeStackJobsScopedTo(instances map[string]string) MergeStackJobStore
}

// scopeMergeStacks narrows store to the instances of the self-hosted sources,
// when it can be.
func scopeMergeStacks(store MergeStackJobStore, sources []Source) MergeStackJobStore {
	scoper, ok := store.(MergeStackJobScoper)
	instances := instancesOf(sources)
	if !ok || len(instances) == 0 {
		return store
	}

	return scoper.MergeStackJobsScopedTo(instances)
}

const (
	// mergeStackFinishedKeep is how long a finished job stays listed.
	mergeStackFinishedKeep = 24 * time.Hour
	// mergeStackPoll is how often a job waiting on checks looks again when
	// nothing woke it. A publish of the snapshot that touches the member the
	// job waits on runs it at once, so this is a fallback for a member the board
	// doesn't list or a webhook that never came. Forge API use stays near zero.
	mergeStackPoll = 5 * time.Minute
	// mergeStackMaxSteps bounds the work done for one job in one pass.
	mergeStackMaxSteps = 64
)

// mergeStacksConfig is nil on an Aggregator that never called EnableMergeStacks.
type mergeStacksConfig struct {
	store MergeStackJobStore
	// wake tells RunMergeStacks a job was created or the board changed.
	wake chan struct{}
	// mu makes a pass the only one running, so a job is never advanced twice at once.
	mu sync.Mutex
}

// EnableMergeStacks turns on running merge-stack jobs.
func (a *Aggregator) EnableMergeStacks(store MergeStackJobStore) {
	a.stacks = &mergeStacksConfig{store: store, wake: make(chan struct{}, 1)}
}

// MergeStacksChanged tells the runner a job was created, so it runs at once.
func (a *Aggregator) MergeStacksChanged() {
	if a.stacks == nil {
		return
	}
	select {
	case a.stacks.wake <- struct{}{}:
	default:
	}
}

// RunMergeStacks runs the live jobs at start, when one is created, at the time
// a job asked to wait until, when a publish of the snapshot changes the row of
// a member a job is at, and every mergeStackPoll as a fallback, until ctx ends.
// Jobs come from the store each time, so a restart loses nothing.
func (a *Aggregator) RunMergeStacks(ctx context.Context) {
	cfg := a.stacks
	if cfg == nil {
		return
	}
	snaps, unsubscribe := a.Subscribe()
	defer unsubscribe()

	for {
		// What the board says is read before the pass, so a publish that lands
		// while the pass saves its progress still differs from it.
		board := a.mergeStackBoard(ctx)
		a.ProcessMergeStacks(ctx)
		seen := a.mergeStackRows(ctx, board)
		timer := time.NewTimer(a.untilNextMergeStack(ctx))
		if !a.awaitMergeStacks(ctx, cfg, snaps, timer, seen) {
			return
		}
	}
}

// awaitMergeStacks blocks until a job needs a look, and reports false once ctx
// ended. A snapshot that leaves the rows of the jobs' members as they were
// (the one a pass itself sends is such) does not count.
func (a *Aggregator) awaitMergeStacks(ctx context.Context, cfg *mergeStacksConfig, snaps <-chan Snapshot, timer *time.Timer, seen map[string]string) bool {
	defer timer.Stop()
	for {
		select {
		case <-ctx.Done():
			return false
		case <-cfg.wake:
		case <-timer.C:
		case _, open := <-snaps:
			if !open || maps.Equal(seen, a.mergeStackRows(ctx, nil)) {
				continue
			}
		}

		return ctx.Err() == nil
	}
}

// mergeStackBoard is what the board says of each member of the live jobs.
func (a *Aggregator) mergeStackBoard(ctx context.Context) map[string]string {
	jobs, err := a.stacks.store.LiveMergeStackJobs(ctx)
	board := map[string]string{}
	if err != nil {
		return board
	}
	for _, j := range jobs {
		for _, m := range j.Members {
			board[boardKey(j, m)] = a.boardFact(j, m)
		}
	}

	return board
}

func boardKey(j MergeStackJob, member int) string {
	return fmt.Sprintf("%s|%s|%d", j.Forge, j.Repo, member)
}

func (a *Aggregator) boardFact(j MergeStackJob, member int) string {
	row, found := a.stackFacts(j.Forge, j.Repo, member)

	return fmt.Sprintf("%t|%s|%s|%s|%v", found, row.HeadSHA, row.BaseBranch, row.CI, row.AutoMergeEnabled != nil && *row.AutoMergeEnabled)
}

// mergeStackRows is, for each live job, the job's step and what the board says
// of the member it is at. It changes when a publish touches that member. A
// member in known is taken as known says, not as the board says now.
func (a *Aggregator) mergeStackRows(ctx context.Context, known map[string]string) map[string]string {
	jobs, err := a.stacks.store.LiveMergeStackJobs(ctx)
	rows := make(map[string]string, len(jobs))
	if err != nil {
		return rows
	}
	for _, j := range jobs {
		if j.Step >= len(j.Members) {
			continue
		}
		fact, ok := known[boardKey(j, j.Members[j.Step])]
		if !ok {
			fact = a.boardFact(j, j.Members[j.Step])
		}
		rows[j.ID] = fmt.Sprintf("%d/%s|%s", j.Step, j.Phase, fact)
	}

	return rows
}

// untilNextMergeStack is how long until a job next needs a look: its retry
// time, or the poll for one waiting on checks. With none live, a long time:
// only a wake-up matters.
func (a *Aggregator) untilNextMergeStack(ctx context.Context) time.Duration {
	jobs, err := a.stacks.store.LiveMergeStackJobs(ctx)
	if err != nil {
		slog.Warn("merge stacks: could not load the jobs", "error", err)

		return time.Minute
	}
	wait := 24 * time.Hour
	now := a.now()
	for _, j := range jobs {
		if j.RetryAt != nil {
			wait = min(wait, j.RetryAt.Sub(now))
		} else {
			wait = min(wait, mergeStackPoll)
		}
	}

	return max(wait, time.Second)
}

// ProcessMergeStacks advances every live job as far as it goes, one job at a
// time and one pass at a time.
func (a *Aggregator) ProcessMergeStacks(ctx context.Context) {
	cfg := a.stacks
	if cfg == nil {
		return
	}
	cfg.mu.Lock()
	defer cfg.mu.Unlock()
	ctx = apistats.WithKind(ctx, apistats.KindUserAction)

	if err := cfg.store.PruneMergeStackJobs(ctx, a.now().Add(-mergeStackFinishedKeep)); err != nil {
		slog.Warn("merge stacks: could not prune finished jobs", "error", err)
	}
	jobs, err := cfg.store.LiveMergeStackJobs(ctx)
	if err != nil {
		slog.Warn("merge stacks: could not load the jobs", "error", err)

		return
	}
	for _, job := range jobs {
		if ctx.Err() != nil {
			return
		}
		a.advanceMergeStack(ctx, job)
	}
	if len(jobs) > 0 {
		a.notifyCurrent()
	}
}

// advanceMergeStack runs job until it has to wait.
func (a *Aggregator) advanceMergeStack(ctx context.Context, job MergeStackJob) {
	client, ok := a.sourceFor(job.Forge).(StackMemberClient)
	if !ok {
		a.failUnservedMergeStack(ctx, job)

		return
	}
	if a.waitingOnBoard(job) {
		return
	}
	merger := StackMerger{
		Store:  a.stacks.store,
		Forge:  recordedStackForge{StackMergeForge: NewStackForge(job.Forge, client, a.stackFacts), agg: a, kind: job.Forge},
		Now:    a.now,
		Merges: a.merges,
	}
	for range mergeStackMaxSteps {
		next, err := merger.Advance(ctx, job)
		if err != nil {
			if !errors.Is(err, ErrMergeStackJobGone) {
				slog.Warn("merge stacks: could not advance the job", "job", job.ID, "error", err)
				a.recordStackDecision(ctx, job, DecisionNotAdvanced, "")
			}

			return
		}
		a.forgetStack(job.ID, DecisionNotAdvanced, DecisionNotEnded)
		if next.Equal(job) {
			// Unchanged after the wait was over: the forge answered, and the
			// job is held by something else now.
			if job.RetryAt != nil && !job.RetryAt.After(a.now()) {
				a.forgetStack(job.ID, DecisionWaiting)
			}

			return
		}
		a.noteMergeStack(ctx, next)
		job = next
	}
	slog.Warn("merge stacks: a pass reached its step limit, so the job goes on in the next", "job", job.ID, "steps", mergeStackMaxSteps)
	a.MergeStacksChanged()
}

// failUnservedMergeStack ends a job whose forge has no client that can run it.
// Left alone it would be tried, and logged, again and again for nothing.
func (a *Aggregator) failUnservedMergeStack(ctx context.Context, job MergeStackJob) {
	merger := StackMerger{Store: a.stacks.store, Now: a.now}
	next, err := merger.fail(ctx, job, ActionNotMergeable, "This forge can't merge a stack in order.")
	switch {
	case err == nil:
		a.noteMergeStack(ctx, next)
	case !errors.Is(err, ErrMergeStackJobGone):
		slog.Warn("merge stacks: could not end a job the forge can't serve", "forge", job.Forge, "job", job.ID, "error", err)
		a.recordStackDecision(ctx, job, DecisionNotEnded, "")
	}
}

// noteMergeStack records a job that was just saved as stopped, or as waiting
// out a forge. Progress is told by the writes the job makes.
func (a *Aggregator) noteMergeStack(ctx context.Context, job MergeStackJob) {
	switch {
	case job.Status == MergeStackFailed:
		a.recordStackDecision(ctx, job, DecisionFailed, job.Code)
	case job.Status == MergeStackRefused:
		a.recordStackDecision(ctx, job, DecisionRefused, job.Code)
	case job.RetryAt != nil:
		a.recordStackDecision(ctx, job, DecisionWaiting, job.Code)
	default:
		a.forgetStack(job.ID)
	}
}

// recordStackDecision records a decision about job, naming the member it is at.
func (a *Aggregator) recordStackDecision(ctx context.Context, job MergeStackJob, outcome DecisionOutcome, reason ActionCode) {
	d := AutomationDecision{
		By: AutomationMergeStack, Outcome: outcome, Forge: job.Forge, Repo: job.Repo,
		Reason: string(reason), Job: job.ID,
	}
	if len(job.Members) > 0 {
		d.Number = job.Members[min(job.Step, len(job.Members)-1)]
	}
	a.recordDecision(ctx, d)
}

// stackFacts is the snapshot's row of a pull request, for StackForge.
func (a *Aggregator) stackFacts(forge Forge, repo string, number int) (PullRequest, bool) {
	return findPR(a.Get(), QueuedAction{Forge: forge, Repo: repo, Number: number})
}

// waitingOnBoard reports whether job is waiting for the checks of its member
// and the board already says they run. The row is taken only for the member's
// own head and for the branch it targets by now, as StackForge does.
func (a *Aggregator) waitingOnBoard(job MergeStackJob) bool {
	if job.Status != MergeStackRunning || job.Phase != MergeStackMerging || job.RetryAt != nil || job.Step >= len(job.Members) {
		return false
	}
	row, found := a.stackFacts(job.Forge, job.Repo, job.Members[job.Step])

	return found && row.CI == CIPending && row.BaseBranch == job.Base && row.HeadSHA != ""
}
