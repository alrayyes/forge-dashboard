package dashboard

import (
	"context"
	"errors"
	"log/slog"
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
	// mergeStackPoll is how often a job waiting on checks looks again. A row
	// of the snapshot that says the checks still run answers without a request,
	// so the look is cheap until they are over.
	mergeStackPoll = 30 * time.Second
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
// a job asked to wait until, and every mergeStackPoll while one waits on its
// checks, until ctx ends. Jobs come from the store each time, so a restart
// loses nothing.
func (a *Aggregator) RunMergeStacks(ctx context.Context) {
	cfg := a.stacks
	if cfg == nil {
		return
	}

	for {
		a.ProcessMergeStacks(ctx)
		timer := time.NewTimer(a.untilNextMergeStack(ctx))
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
	}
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
		slog.Warn("merge stacks: the forge can't serve a job", "forge", job.Forge, "job", job.ID)

		return
	}
	if a.waitingOnBoard(job) {
		return
	}
	merger := StackMerger{
		Store: a.stacks.store,
		Forge: NewStackForge(job.Forge, client, a.stackFacts),
		Now:   a.now,
	}
	for range mergeStackMaxSteps {
		next, err := merger.Advance(ctx, job)
		if err != nil {
			if !errors.Is(err, ErrMergeStackJobGone) {
				slog.Warn("merge stacks: could not advance the job", "job", job.ID, "error", err)
			}

			return
		}
		if next.Equal(job) {
			return
		}
		job = next
	}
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
