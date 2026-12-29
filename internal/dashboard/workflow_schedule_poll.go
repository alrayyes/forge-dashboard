package dashboard

import (
	"context"
	"errors"
	"log/slog"
	"slices"
	"strings"
	"time"

	"github.com/alrayyes/forge-dashboard/internal/apistats"
)

const (
	// scheduleFailureLimit is how many reads in a row may fail before a pass
	// stops asking a forge: by then the forge itself is the likely cause.
	scheduleFailureLimit = 3
	// scheduleRereadAfter is how long "no scheduled workflows" is believed for
	// a repository whose default branch's newest commit isn't known.
	scheduleRereadAfter = time.Hour
)

type scheduleRepo struct {
	forge Forge
	repo  string
}

// scheduleKept is what the store holds when a pass starts.
type scheduleKept struct {
	reads     map[scheduleRepo]ScheduleRead
	scheduled map[scheduleRepo]bool
	heads     map[scheduleRepo]string
}

// CollectSchedules reads the scheduled workflows of every repository, and the
// last scheduled run of each, into store. A repository that had none is left
// alone until its default branch moves. What can't be read, for a spent budget
// or a failure, is marked so, and what was kept stays.
func (a *Aggregator) CollectSchedules(ctx context.Context, store ScheduleStore) {
	snap := a.Get()
	kept, err := keptSchedules(ctx, store, snap)
	if err != nil {
		slog.Warn("schedules: could not list what was read", "error", err)

		return
	}
	ctx = apistats.WithKind(ctx, apistats.KindDetails)
	if a.scheduleFailures == nil {
		a.scheduleFailures = map[scheduleRepo]bool{}
	}
	for _, src := range a.sources {
		lister, ok := src.(ScheduleLister)
		if !ok || !lister.ReadsSchedules() {
			continue
		}
		pass := &schedulePass{agg: a, store: store, lister: lister, forge: src.Forge(), snap: snap, kept: kept}
		for _, repo := range pass.repos() {
			if ctx.Err() != nil {
				return
			}
			pass.read(ctx, repo)
		}
	}
}

func keptSchedules(ctx context.Context, store ScheduleStore, snap Snapshot) (scheduleKept, error) {
	kept := scheduleKept{map[scheduleRepo]ScheduleRead{}, map[scheduleRepo]bool{}, map[scheduleRepo]string{}}
	reads, err := store.ScheduleReads(ctx)
	if err != nil {
		return kept, err //nolint:wrapcheck // the store says what failed
	}
	workflows, err := store.WorkflowSchedules(ctx)
	if err != nil {
		return kept, err //nolint:wrapcheck // the store says what failed
	}
	for _, r := range reads {
		kept.reads[scheduleRepo{r.Forge, r.Repo}] = r
	}
	for _, w := range workflows {
		kept.scheduled[scheduleRepo{w.Forge, w.Repo}] = true
	}
	for _, b := range snap.MainBranches {
		kept.heads[scheduleRepo{b.Forge, b.FullName}] = b.Tip
	}

	return kept, nil
}

// schedulePass is one pass over one forge's repositories.
type schedulePass struct {
	agg      *Aggregator
	store    ScheduleStore
	lister   ScheduleLister
	forge    Forge
	snap     Snapshot
	kept     scheduleKept
	failures int
}

// repos lists the forge's repositories, the ones whose own read failed last
// time at the end, so a few bad ones can't end every pass before the rest are
// read. One that was only passed over stays where it was.
func (p *schedulePass) repos() []string {
	var repos []string
	for _, repo := range p.snap.Repos {
		if repo.Forge == p.forge {
			repos = append(repos, repo.FullName)
		}
	}
	failed := func(repo string) int {
		if p.agg.scheduleFailures[scheduleRepo{p.forge, repo}] {
			return 1
		}

		return 0
	}
	slices.SortStableFunc(repos, func(x, y string) int { return failed(x) - failed(y) })

	return repos
}

// blocked says why the forge may not be asked about a repository now, empty
// when it may.
func (p *schedulePass) blocked(owner, name string) ScheduleReason {
	if p.failures >= scheduleFailureLimit {
		return ScheduleReadFailed
	}
	if _, held := p.agg.holdFor(p.snap, p.forge, owner, name, apistats.KindDetails); held {
		return ScheduleBudgetSpent
	}

	return ""
}

// unchanged says a repository is still known to have no scheduled workflow.
func (p *schedulePass) unchanged(repo string) bool {
	key := scheduleRepo{p.forge, repo}
	read := p.kept.reads[key]
	if p.kept.scheduled[key] || read.ReadAt.IsZero() || read.Reason != "" {
		return false
	}
	if head := p.kept.heads[key]; head != "" {
		return head == read.Head
	}

	return p.agg.now().Sub(read.ReadAt) < scheduleRereadAfter
}

func (p *schedulePass) read(ctx context.Context, repo string) {
	owner, name, ok := strings.Cut(repo, "/")
	if !ok || p.unchanged(repo) {
		return
	}
	if reason := p.blocked(owner, name); reason != "" {
		p.note(p.store.FailWorkflowSchedules(ctx, p.forge, repo, reason))

		return
	}
	workflows, err := p.lister.ListWorkflowSchedules(ctx, owner, name)
	if err != nil {
		if ctx.Err() == nil {
			p.failed(repo)
			slog.Warn("schedules: could not read a repository", "forge", p.forge, "error", err)
			p.note(p.store.FailWorkflowSchedules(ctx, p.forge, repo, ScheduleReadFailed))
		}

		return
	}
	p.failures = 0
	delete(p.agg.scheduleFailures, scheduleRepo{p.forge, repo})
	head := p.kept.heads[scheduleRepo{p.forge, repo}]
	if err := p.store.SaveWorkflowSchedules(ctx, p.forge, repo, head, workflows, p.agg.now()); err != nil {
		p.note(err)

		return
	}
	for _, workflow := range workflows {
		p.lastRun(ctx, repo, owner, name, workflow.File)
	}
}

func (p *schedulePass) lastRun(ctx context.Context, repo, owner, name, file string) {
	if reason := p.blocked(owner, name); reason != "" {
		p.note(p.store.FailScheduledLastRun(ctx, p.forge, repo, file, reason))

		return
	}
	run, err := p.lister.LastScheduledRun(ctx, owner, name, file)
	switch {
	case ctx.Err() != nil:
	case errors.Is(err, ErrScheduledRunOutOfReach):
		p.note(p.store.FailScheduledLastRun(ctx, p.forge, repo, file, ScheduleRunOutOfReach))
	case err != nil:
		p.failed(repo)
		slog.Warn("schedules: could not read a last run", "forge", p.forge, "error", err)
		p.note(p.store.FailScheduledLastRun(ctx, p.forge, repo, file, ScheduleReadFailed))
	default:
		p.failures = 0
		p.note(p.store.SaveScheduledLastRun(ctx, p.forge, repo, file, run, p.agg.now()))
	}
}

// failed counts a read the forge didn't answer.
func (p *schedulePass) failed(repo string) {
	p.failures++
	p.agg.scheduleFailures[scheduleRepo{p.forge, repo}] = true
}

// note logs a write to the store that failed. The next pass writes again.
func (p *schedulePass) note(err error) {
	if err != nil {
		slog.Warn("schedules: could not save", "forge", p.forge, "error", err)
	}
}

// RunScheduleCollection collects the schedules once the first refresh has said
// which repositories there are, then every interval.
func (a *Aggregator) RunScheduleCollection(ctx context.Context, store ScheduleStore, interval time.Duration) {
	a.WaitFirstRefresh(ctx, 2*time.Minute)
	for ctx.Err() == nil {
		a.CollectSchedules(ctx, store)
		select {
		case <-ctx.Done():
			return
		case <-time.After(interval):
		}
	}
}
