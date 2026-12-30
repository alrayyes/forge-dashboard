package dashboard

import (
	"context"
	"errors"
	"fmt"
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
	// branches are the default branches' names.
	branches map[scheduleRepo]string
	// ignored is keyed forge/owner/name.
	ignored map[string]bool
	// workflows are the ones kept before the pass.
	workflows []StoredSchedule
}

// republishIfListedChanged tells subscribers again when what the rows list of
// the kept workflows is no longer before.
func (a *Aggregator) republishIfListedChanged(ctx context.Context, store ScheduleStore, before string) {
	workflows, err := store.WorkflowSchedules(ctx)
	if err != nil {
		slog.Warn("schedules: could not list what was read", "error", err)

		return
	}
	if listedOfSchedules(workflows) != before {
		a.Republish()
	}
}

// listedOfSchedules is all a default-branch row takes from workflows: the
// missed or inactive line of each that has one, and the name, state and run by
// hand its failure line is drawn with.
func listedOfSchedules(workflows []StoredSchedule) string {
	var listed strings.Builder
	for _, w := range workflows {
		fmt.Fprintf(&listed, "%q %q %q %q %q", w.Forge, w.Repo, w.File, w.Name, w.State)
		if w.State == WorkflowDisabledInactivity {
			fmt.Fprintf(&listed, " inactive %q", w.URL)
		}
		writeListedMissed(&listed, &w)
		if run := w.HandRunAfter(w.FailedSince()); run != nil {
			fmt.Fprintf(&listed, " failed hand %d %q", run.ID, run.Status)
		}
		listed.WriteByte('\n')
	}

	return listed.String()
}

// CollectSchedules reads the scheduled workflows of every repository, and the
// last scheduled run of each, into store. An ignored repository isn't asked
// about. A repository that had none is left
// alone until its default branch moves. What can't be read, for a spent budget
// or a failure, is marked so, and what was kept stays. Subscribers are told
// again when the pass changed what a default-branch row lists.
func (a *Aggregator) CollectSchedules(ctx context.Context, store ScheduleStore) {
	snap := a.Get()
	kept, err := keptSchedules(ctx, store, snap)
	if err != nil {
		slog.Warn("schedules: could not list what was read", "error", err)

		return
	}
	// Deferred so that a pass cut short still tells what it wrote.
	defer a.republishIfListedChanged(context.WithoutCancel(ctx), store, listedOfSchedules(kept.workflows))
	ctx = apistats.WithKind(ctx, apistats.KindDetails)
	if a.scheduleFailures == nil {
		a.scheduleFailures = map[scheduleRepo]bool{}
	}
	for _, src := range a.sources {
		lister, ok := src.(ScheduleLister)
		if !ok || !lister.ReadsSchedules() {
			continue
		}
		pass := &schedulePass{agg: a, store: store, lister: lister, forge: src.Forge(), snap: snap, kept: kept, limited: map[string]bool{}}
		for _, repo := range pass.repos() {
			if ctx.Err() != nil {
				return
			}
			pass.read(ctx, repo)
		}
		pass.handRuns(ctx)
	}
}

// writeListedMissed adds what the missed line of a workflow is drawn with.
func writeListedMissed(listed *strings.Builder, w *StoredSchedule) {
	missed := w.Missed()
	if missed == nil {
		return
	}
	var last time.Time
	if missed.LastRunAt != nil {
		last = *missed.LastRunAt
	}
	var lastURL string
	if url := w.LastRunURL(); url != nil {
		lastURL = *url
	}
	fmt.Fprintf(listed, " missed %d %d %d %d %q %q %t %q",
		missed.FirstDueAt.Unix(), missed.DueCount, last.Unix(), w.NewestRunID, w.URL, w.State, w.Dispatchable, lastURL)
	if run := w.ShownHandRun(); run != nil {
		fmt.Fprintf(listed, " hand %d %q", run.ID, run.Status)
	}
}

// handRuns reads the newest run by hand, on the default branch, of each
// workflow that can be run by hand and is missed, never run by its schedule, or
// failing. Only the repositories of this pass are asked about, and only those
// whose default branch is known.
func (p *schedulePass) handRuns(ctx context.Context) {
	workflows, err := p.store.WorkflowSchedules(ctx)
	if err != nil {
		p.note(err)

		return
	}
	repos := p.repos()
	for _, w := range workflows {
		if ctx.Err() != nil {
			return
		}
		if w.Forge != p.forge || !w.Dispatchable || !slices.Contains(repos, w.Repo) {
			continue
		}
		since, wanted := w.HandRunWanted()
		branch := p.kept.branches[scheduleRepo{w.Forge, w.Repo}]
		if !wanted || branch == "" {
			continue
		}
		owner, name, ok := strings.Cut(w.Repo, "/")
		if !ok || p.blocked(owner, name) != "" {
			continue
		}
		run, err := p.lister.LastHandRun(ctx, owner, name, w.File, branch, since)
		if err != nil {
			// What was kept stays: the next pass asks again.
			slog.Warn("schedules: could not read a run by hand", "forge", p.forge, "error", err)
			p.refusal(owner, err)

			continue
		}
		p.note(p.store.SaveScheduledHandRun(ctx, p.forge, w.Repo, w.File, run))
	}
}

func keptSchedules(ctx context.Context, store ScheduleStore, snap Snapshot) (scheduleKept, error) {
	kept := scheduleKept{reads: map[scheduleRepo]ScheduleRead{}, scheduled: map[scheduleRepo]bool{}, heads: map[scheduleRepo]string{}, branches: map[scheduleRepo]string{}}
	reads, err := store.ScheduleReads(ctx)
	if err != nil {
		return kept, err //nolint:wrapcheck // the store says what failed
	}
	workflows, err := store.WorkflowSchedules(ctx)
	if err != nil {
		return kept, err //nolint:wrapcheck // the store says what failed
	}
	if kept.ignored, err = store.ScheduleIgnoredRepos(ctx); err != nil {
		return kept, err //nolint:wrapcheck // the store says what failed
	}
	for _, r := range reads {
		kept.reads[scheduleRepo{r.Forge, r.Repo}] = r
	}
	kept.workflows = workflows
	for _, w := range workflows {
		kept.scheduled[scheduleRepo{w.Forge, w.Repo}] = true
	}
	for _, b := range snap.MainBranches {
		kept.heads[scheduleRepo{b.Forge, b.FullName}] = b.Tip
		kept.branches[scheduleRepo{b.Forge, b.FullName}] = b.Branch
	}

	return kept, nil
}

// schedulePass is one pass over one forge's repositories.
type schedulePass struct {
	agg    *Aggregator
	store  ScheduleStore
	lister ScheduleLister
	forge  Forge
	snap   Snapshot
	kept   scheduleKept
	// failures counts the repositories in a row that had a read fail.
	failures int
	// limited are the owners the forge has refused for their rate limit.
	limited map[string]bool
}

// repos lists the forge's repositories that aren't ignored, the ones whose own read failed last
// time at the end, so a few bad ones can't end every pass before the rest are
// read. One that was only passed over stays where it was.
func (p *schedulePass) repos() []string {
	var repos []string
	for _, repo := range p.snap.Repos {
		if repo.Forge == p.forge && !p.kept.ignored[string(p.forge)+"/"+repo.FullName] {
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
	if _, held := p.agg.holdFor(p.snap, p.forge, owner, name, apistats.KindDetails); held || p.limited[owner] {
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
			slog.Warn("schedules: could not read a repository", "forge", p.forge, "error", err)
			reason := p.refusal(owner, err)
			p.note(p.store.FailWorkflowSchedules(ctx, p.forge, repo, reason))
			if reason == ScheduleReadFailed {
				p.tally(repo, true)
			}
		}

		return
	}
	head := p.kept.heads[scheduleRepo{p.forge, repo}]
	if err := p.store.SaveWorkflowSchedules(ctx, p.forge, repo, head, workflows, p.agg.now()); err != nil {
		p.note(err)

		return
	}
	failed := false
	for _, workflow := range workflows {
		failed = p.lastRun(ctx, repo, owner, name, workflow.File) || failed
	}
	p.tally(repo, failed)
}

// refusal is the reason to keep for a read that came back with err.
func (p *schedulePass) refusal(owner string, err error) ScheduleReason {
	if refused, ok := errors.AsType[*ClientError](err); ok && refused.Kind == ForgeErrorRateLimited {
		p.limited[owner] = true

		return ScheduleBudgetSpent
	}

	return ScheduleReadFailed
}

// tally counts a repository once, however many of its reads failed, so one bad
// repository can't end the pass.
func (p *schedulePass) tally(repo string, failed bool) {
	key := scheduleRepo{p.forge, repo}
	if !failed {
		p.failures = 0
		delete(p.agg.scheduleFailures, key)

		return
	}
	p.failures++
	p.agg.scheduleFailures[key] = true
}

// lastRun says whether the forge failed to answer.
func (p *schedulePass) lastRun(ctx context.Context, repo, owner, name, file string) bool {
	if reason := p.blocked(owner, name); reason != "" {
		p.note(p.store.FailScheduledLastRun(ctx, p.forge, repo, file, reason))

		return false
	}
	run, err := p.lister.LastScheduledRun(ctx, owner, name, file)
	switch {
	case ctx.Err() != nil:
	case errors.Is(err, ErrScheduledRunOutOfReach):
		p.note(p.store.FailScheduledLastRun(ctx, p.forge, repo, file, ScheduleRunOutOfReach))
	case err != nil:
		slog.Warn("schedules: could not read a last run", "forge", p.forge, "error", err)
		reason := p.refusal(owner, err)
		p.note(p.store.FailScheduledLastRun(ctx, p.forge, repo, file, reason))

		return reason == ScheduleReadFailed
	default:
		p.note(p.store.SaveScheduledLastRun(ctx, p.forge, repo, file, run, p.agg.now()))
	}

	return false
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
