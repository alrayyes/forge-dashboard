package dashboard

import (
	"context"
	"log/slog"
	"slices"
	"sync"
	"sync/atomic"
	"time"
)

// A person's refresh stops waiting at the user deadline, but the forge keeps
// the scheduled deadline to answer in. A read its pass left behind runs on, and
// its outcome is put on the board when it comes (#5059).

// flight is one source's fetch, which can outlive the pass that started it.
type flight struct {
	i int
	// pass is which pass of its source this fetch began in, counted from the start.
	pass int64
	seq  uint64
	// cancel ends this fetch alone.
	cancel context.CancelFunc
	// reads and forge name this fetch in the open reads while it is left behind.
	reads *openReads
	forge Forge

	mu    sync.Mutex
	state flightState
	// stops releases the timer and hook that can end a read left behind.
	stops []func() bool
	// behind is set from when the pass leaves the read until its outcome is
	// applied to the board, or it is dropped.
	behind atomic.Bool
}

type flightState int

const (
	flightWaited flightState = iota // its pass is waiting for the answer
	flightLeft                      // its pass moved on, the read goes on
	flightOver                      // answered or given up on
)

// ends is when the read left behind has its outcome on the board or is dropped.
func (f *flight) ends() {
	if f.reads != nil {
		f.reads.end(f.seq, f.forge)
	}
}

func (f *flight) in(state flightState) bool {
	f.mu.Lock()
	defer f.mu.Unlock()

	return f.state == state
}

// stopWaiting ends the pass's wait. early leaves the read running.
func (f *flight) stopWaiting(early bool) {
	f.mu.Lock()
	defer f.mu.Unlock()
	if f.state != flightWaited {
		return
	}
	f.state = flightOver
	if early {
		f.state = flightLeft
		f.behind.Store(true)
		if f.reads != nil {
			f.reads.begin(f.seq, f.forge)
		}
	}
}

// deliver hands res to the pass if it still waits, and says what state the read
// was in. answers has room for one answer per source, so it never blocks.
func (f *flight) deliver(answers chan<- sourceAnswer, res Result) flightState {
	f.mu.Lock()
	defer f.mu.Unlock()
	was := f.state
	if was == flightWaited {
		answers <- sourceAnswer{f.i, res}
	}
	f.state = flightOver
	for _, stop := range f.stops {
		stop()
	}

	return was
}

// release frees a finished fetch's context. A read left behind keeps it.
func (f *flight) release() {
	if !f.in(flightLeft) {
		f.cancel()
	}
}

// leave gives a read its pass stopped waiting for the rest of the scheduled
// deadline, counted from when the pass began. It also ends with the
// Aggregator's run.
func (a *Aggregator) leave(ctx context.Context, f *flight, started time.Time) {
	stops := []func() bool{a.fetchAfter(max(a.fetchDeadline-a.now().Sub(started), 0), func() { a.expire(ctx, f) })}
	if a.debounceOwner != nil {
		stops = append(stops, context.AfterFunc(a.debounceOwner, f.cancel))
	}

	f.mu.Lock()
	defer f.mu.Unlock()
	if f.state != flightLeft {
		for _, stop := range stops {
			stop()
		}

		return
	}
	f.stops = stops
}

// expire gives up on a read still silent at the scheduled deadline. It counts
// as a missed pass.
func (a *Aggregator) expire(ctx context.Context, f *flight) {
	// Refused once the Aggregator is replaced or stopped. Its run ending, or
	// the stop, cancels the fetch.
	end, ok := a.work.enter()
	if !ok {
		return
	}
	defer end()

	f.mu.Lock()
	if f.state != flightLeft {
		f.mu.Unlock()

		return
	}
	f.state = flightOver
	f.mu.Unlock()
	f.cancel()

	slog.Warn("fetch deadline passed with the forge still fetching", "forge", a.sources[f.i].Forge(), "path", "deadline", "running_for", a.fetchAge(f.i), "deadline", a.fetchDeadline, "since_start", a.sinceStart(), "pass", f.pass)
	health := a.unreachableFrom(a.Get(), f.i)
	a.applyLate(ctx, f, sourceResult{Health: health, asked: true, missed: true})
}

// applyLate publishes the outcome of a read its pass left behind, with the
// writes that follow any refresh.
func (a *Aggregator) applyLate(ctx context.Context, f *flight, sr sourceResult) {
	// Its fetch recorded stamps whether or not it is folded.
	defer a.rereadHeldArchives()
	previous, snap, news, ok := a.foldLate(ctx, f, sr)
	if !ok {
		return
	}
	a.sayBranchStatus(ctx, news)
	logRateLimitTransitions(previous.Forges, snap.Forges)
	a.publish(ctx, snap)
	a.runWrites(ctx, snap)
	a.startWebhookUpgrade(snap)
}

// foldLate is refreshOnce for one forge: it replaces that forge's part of the
// snapshot and leaves the rest as it is. It drops the outcome of a run that has
// ended, and of a read a newer full refresh has overtaken.
func (a *Aggregator) foldLate(ctx context.Context, f *flight, sr sourceResult) (previous, snap Snapshot, news branchStatusNews, ok bool) {
	// It asks the forge, so it stays outside foldMu: a hang holds up no one else.
	a.checkDependabotAcks(ctx)

	// Deferred first, so it saves after the locks are released.
	defer a.comparisons.flush()
	a.foldMu.Lock()
	defer a.foldMu.Unlock()
	defer f.behind.Store(false)
	defer f.ends()

	forge := a.sources[f.i].Forge()

	a.mu.RLock()
	before := a.board
	a.mu.RUnlock()
	if before.fullSeq[forge] > f.seq || ctx.Err() != nil || (a.debounceOwner != nil && a.debounceOwner.Err() != nil) {
		return Snapshot{}, Snapshot{}, branchStatusNews{}, false
	}

	at := time.Now()
	logFailedRefresh(sr, forge)
	reads := []forgeRead{a.forgeReadOf(f.i, sr)}
	a.noteHealth(ctx, before, reads, a.behindForges(), at)
	read := rowsRead([]sourceResult{sr})

	a.mu.Lock()
	defer a.mu.Unlock()
	previous = a.snap
	f.ends()
	// The read being applied is no longer behind: left marked, it would keep
	// the removal holds it is itself able to end.
	f.behind.Store(false)
	// Under mu, so a MarkSettled is either seen here or runs on the new board.
	next, eff := apply(a.board, lateRead{seq: f.seq, read: reads[0], behind: a.behindForges(), open: a.openReads.oldest(a.forges())}, at)
	if !eff.wrote {
		return Snapshot{}, Snapshot{}, branchStatusNews{}, false
	}
	// Before the board shows the rows: a scheduled refresh that sees them has to
	// see what reading them cost too (#8779).
	a.noteSpendOf(f.i, sr.Result)
	a.applyBotRequests(eff.asRead, f.seq, eff.covers)
	a.annotateUnderLock(next.snap.PullRequests, f.seq, eff.covers, read)
	// Handed back, not said here: the recorder writes to storage, which mu
	// must not wait for.
	news = a.noteBranchOutcomes(ctx, previous.MainBranches, next.snap.MainBranches, eff.branches, at)
	a.noteRecorders(&news, previous, next.snap, at)
	a.board = next
	a.recordComparisons(eff.compared)
	a.recordFailedRefresh(ctx, sr, forge, next.snap)

	return previous, next.snap, news, true
}

// replaceForge is snap with forge's health and rows replaced by r's, in new slices.
func replaceForge(snap Snapshot, forge Forge, r Result) Snapshot {
	rest := rowsWhere(snap, func(other Forge) bool { return other != forge })
	rest.PullRequests = append(rest.PullRequests, r.PullRequests...)
	rest.Issues = append(rest.Issues, r.Issues...)
	rest.Repos = append(rest.Repos, r.Repos...)
	rest.MainBranches = append(rest.MainBranches, r.MainBranches...)
	snap.PullRequests, snap.Issues, snap.Repos, snap.MainBranches = rest.PullRequests, rest.Issues, rest.Repos, rest.MainBranches
	snap.Forges = slices.Clone(snap.Forges)
	if i := slices.IndexFunc(snap.Forges, func(h ForgeHealth) bool { return h.Forge == forge }); i >= 0 {
		snap.Forges[i] = r.Health
	} else {
		snap.Forges = append(snap.Forges, r.Health)
	}

	return snap
}

// rowsWhere is a copy of the rows in snap whose forge keep accepts.
func rowsWhere(snap Snapshot, keep func(Forge) bool) Result {
	return Result{
		PullRequests: slices.DeleteFunc(slices.Clone(snap.PullRequests), func(pr PullRequest) bool { return !keep(pr.Forge) }),
		Issues:       slices.DeleteFunc(slices.Clone(snap.Issues), func(i Issue) bool { return !keep(i.Forge) }),
		Repos:        slices.DeleteFunc(slices.Clone(snap.Repos), func(r Repo) bool { return !keep(r.Forge) }),
		MainBranches: slices.DeleteFunc(slices.Clone(snap.MainBranches), func(b MainBranch) bool { return !keep(b.Forge) }),
	}
}

// heldWhileReading is forge's part of a refresh that did not ask it or stopped
// waiting for it, because a read left behind is still running: the rows it had,
// shown as slow. It counts as no miss. behind is false when that read's outcome
// reached the board in the meantime, which then stands. A forge that is starting,
// or down, stays so until a read succeeds.
func heldWhileReading(behind bool, earlier Snapshot, goodAt map[Forge]time.Time, forge Forge) Result {
	held := rowsWhere(earlier, func(other Forge) bool { return other == forge })
	prev, ok := healthOf(earlier, forge)
	switch {
	case !ok:
		held.Health = ForgeHealth{Forge: forge, Reachable: true, Cause: ForgeCauseSlow}
	case !behind || prev.Starting || !prev.Reachable:
		held.Health = prev
	default:
		held.Health = notSlow(prev)
		held.Health.Cause = ForgeCauseSlow
		if at, good := goodAt[forge]; good {
			held.Health.RowsReadAt = &at
		}
	}

	return held
}
