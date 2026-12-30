package dashboard

import (
	"context"
	"log/slog"
	"slices"
	"strings"
	"sync"
	"time"

	"github.com/alrayyes/forge-dashboard/internal/apistats"
)

const (
	// milestoneFailureLimit is how many reads in a row may fail before a pass
	// gives up on a forge: by then the forge itself is the likely cause.
	milestoneFailureLimit = 3
	// milestoneRereadWait is the longest a visit waits for the re-reads it began.
	milestoneRereadWait = 3 * time.Second
	// milestoneRereadLimit bounds one shared read, which no single visit owns.
	milestoneRereadLimit = 30 * time.Second
	// MilestoneStaleGap is the least time between two reads of one
	// repository's milestones when events keep marking it stale, so a burst of
	// issue activity costs one read.
	MilestoneStaleGap = time.Minute
	// ForgejoMilestoneRereadAfter is how old a Forgejo repository's milestone
	// list may get before it is read again. Forgejo sends no webhook for a
	// milestone being created, edited, closed or deleted, so this bounds how
	// long such a change goes unseen when no issue event marks the list stale.
	ForgejoMilestoneRereadAfter = time.Hour
	// ForgejoMilestoneViewMaxAge is how old a Forgejo repository's milestone
	// list may be when the Milestones overview is asked for before it is read
	// again then and there. It is the longest a milestone closed, edited or
	// deleted on Forgejo can stay on the overview while someone looks at it.
	ForgejoMilestoneViewMaxAge = 90 * time.Second
	// milestoneRereadParallel is how many repositories one visit reads at once.
	milestoneRereadParallel = 4
)

type milestoneRepo struct {
	forge Forge
	repo  string
}

// BackfillMilestones reads the milestones of every repository that is due: one
// never read, one an event marked stale a gap after its last read, and one not
// listed for long enough, which is an hour on Forgejo and ListRereadAfter
// elsewhere. It reports how many are still unread, and whether a stale one is
// waiting out the gap.
func (a *Aggregator) BackfillMilestones(ctx context.Context, store MilestoneStore) (unread int, waiting bool) {
	reads, err := store.MilestoneReads(ctx)
	if err != nil {
		slog.Warn("milestones backfill: could not list what was read", "error", err)

		return 1, false
	}
	state := map[milestoneRepo]MilestoneRead{}
	for _, r := range reads {
		state[milestoneRepo{r.Forge, r.Repo}] = r
	}

	ctx = apistats.WithKind(ctx, apistats.KindDetails)
	for _, src := range a.sources {
		lister, ok := src.(MilestoneLister)
		if !ok || !lister.ReadsMilestones() {
			continue
		}
		n, wait := a.backfillMilestoneForge(ctx, store, src.Forge(), lister, state)
		unread += n
		waiting = waiting || wait
	}

	return unread, waiting
}

// pendingMilestoneRepos lists a forge's repositories to read, the ones never
// tried before the ones that failed, so one bad repository can't hold back the
// rest.
func pendingMilestoneRepos(repos []Repo, forge Forge, state map[milestoneRepo]MilestoneRead, now time.Time) (pending []string, waiting bool) {
	for _, repo := range repos {
		if repo.Forge != forge {
			continue
		}
		read := state[milestoneRepo{forge, repo.FullName}]
		age := now.Sub(read.ReadAt)
		after := ListRereadAfter
		if forge == ForgeForgejo {
			after = ForgejoMilestoneRereadAfter
		}
		switch {
		case read.ReadAt.IsZero():
			pending = append(pending, repo.FullName)
		case read.Stale && age >= MilestoneStaleGap, now.Sub(read.ListedAt) >= after:
			pending = append(pending, repo.FullName)
		case read.Stale:
			waiting = true
		}
	}
	slices.SortStableFunc(pending, func(x, y string) int {
		failed := func(repo string) int {
			if state[milestoneRepo{forge, repo}].Failed {
				return 1
			}

			return 0
		}

		return failed(x) - failed(y)
	})

	return pending, waiting
}

func (a *Aggregator) backfillMilestoneForge(ctx context.Context, store MilestoneStore, forge Forge, lister MilestoneLister, state map[milestoneRepo]MilestoneRead) (unread int, waiting bool) {
	pending, waiting := pendingMilestoneRepos(a.Get().Repos, forge, state, time.Now())
	unread, failures := len(pending), 0
	for _, repo := range pending {
		owner, name, ok := strings.Cut(repo, "/")
		if !ok || failures >= milestoneFailureLimit || ctx.Err() != nil {
			break
		}
		if _, held := a.holdFor(a.Get(), forge, owner, name, apistats.KindDetails); held {
			continue
		}
		if a.readMilestones(ctx, store, forge, repo, lister, owner, name) {
			unread, failures = unread-1, 0
		} else {
			failures++
		}
	}
	// What was read is what the open count in a snapshot response is built from.
	// A failed read counts too: a repository's first one can end filling.
	if unread < len(pending) || failures > 0 {
		a.Republish()
	}

	return unread, waiting
}

func (a *Aggregator) readMilestones(ctx context.Context, store MilestoneStore, forge Forge, repo string, lister MilestoneLister, owner, name string) bool {
	if err := store.StartMilestoneRead(ctx, forge, repo); err != nil {
		slog.Warn("milestones backfill: could not start", "forge", forge, "error", err)

		return false
	}
	milestones, err := lister.ListMilestones(ctx, owner, name)
	if err != nil {
		slog.Warn("milestones backfill: could not read a repository", "forge", forge, "error", err)
		if err := store.FailMilestoneRead(ctx, forge, repo); err != nil {
			slog.Warn("milestones backfill: could not note the failure", "forge", forge, "error", err)
		}

		return false
	}
	if err := store.SaveMilestoneRead(ctx, forge, repo, milestones, a.now()); err != nil {
		slog.Warn("milestones backfill: could not save", "forge", forge, "error", err)

		return false
	}

	return true
}

// RereadMilestonesOlderThan reads again each repository of forge whose
// milestone list was read longer than maxAge ago, and returns how many it read.
// A repository never read is the backfill's. It serves a visit to the
// Milestones overview: a forge that sends no milestone webhook has no other way
// to show a milestone closed with no issue event near it. Overlapping calls
// share one read of a repository, and a forge whose budget is held is not asked.
//
// It waits for the reads only as long as ctx lasts, so a forge that hangs
// slows a visit by that much and no more: the reads go on, and the list the
// visit answers from is the store's. A repository whose read failed within
// maxAge is left alone, so a forge that errors isn't asked on every visit.
func (a *Aggregator) RereadMilestonesOlderThan(ctx context.Context, store MilestoneStore, forge Forge, maxAge time.Duration) int {
	lister, ok := a.milestoneListerFor(forge)
	if !ok {
		return 0
	}
	// The reads belong to the Aggregator, not to the visit: they go on when
	// the visit leaves, and end when the Aggregator is stopped.
	end, ok := a.work.enter()
	if !ok {
		return 0
	}
	// Taken before listing: a read that ends from here on may be missing from
	// the list, so this visit shares it.
	entered := time.Now()
	snap := a.Get()
	due := a.milestoneReadsOlderThan(ctx, store, snap, forge, maxAge)
	launch, cancelLaunch := context.WithCancel(context.WithoutCancel(ctx))
	stop := a.work.cancelOnStop(cancelLaunch)
	batch := &milestoneReread{
		agg: a, store: store, forge: forge, lister: lister, snap: snap, maxAge: maxAge, entered: entered,
		ctx: apistats.WithKind(launch, apistats.KindDetails),
	}
	finished := make(chan struct{})
	go func() {
		defer end()
		defer cancelLaunch()
		defer stop()
		defer close(finished)
		batch.run(due)
		// Others watching hear of what this visit read.
		if batch.read > 0 {
			a.Republish()
		}
	}()
	select {
	case <-finished:
	case <-ctx.Done():
	}
	batch.mu.Lock()
	defer batch.mu.Unlock()

	return batch.read
}

// milestoneReread is one visit's re-reads of a forge's repositories.
type milestoneReread struct {
	agg     *Aggregator
	store   MilestoneStore
	forge   Forge
	lister  MilestoneLister
	snap    Snapshot
	maxAge  time.Duration
	entered time.Time
	// ctx ends when the Aggregator is stopped, not when the visit leaves.
	ctx context.Context //nolint:containedctx // the reads outlive the call that began them

	mu   sync.Mutex
	read int
}

// run reads each repository of due that may be read, a few at a time, and
// returns when they are all done.
func (b *milestoneReread) run(due []string) {
	var wg sync.WaitGroup
	sem := make(chan struct{}, milestoneRereadParallel)
	for _, repo := range due {
		if !b.mayRead(repo) {
			continue
		}
		sem <- struct{}{}
		wg.Go(func() {
			defer func() { <-sem }()
			if b.one(repo) {
				b.mu.Lock()
				b.read++
				b.mu.Unlock()
			}
		})
	}
	wg.Wait()
}

func (b *milestoneReread) key(repo string) string { return string(b.forge) + "\x00" + repo }

// mayRead says repo is to be read now: the visit is still wanted, its last read
// didn't fail within the bound, and its forge's budget isn't held.
func (b *milestoneReread) mayRead(repo string) bool {
	owner, name, ok := strings.Cut(repo, "/")
	if !ok || b.ctx.Err() != nil || b.agg.milestoneReread.failedWithin(b.key(repo), b.maxAge) {
		return false
	}
	_, held := b.agg.holdFor(b.snap, b.forge, owner, name, apistats.KindDetails)

	return !held
}

// one reads repo, sharing the read with overlapping visits, and says it worked.
func (b *milestoneReread) one(repo string) bool {
	owner, name, _ := strings.Cut(repo, "/")

	return b.agg.milestoneReread.do(b.key(repo), b.entered, func() bool {
		shared, cancel := context.WithTimeout(b.ctx, milestoneRereadLimit)
		defer cancel()

		return b.agg.readMilestones(shared, b.store, b.forge, repo, b.lister, owner, name)
	})
}

// milestoneReadsOlderThan lists the repositories of forge in snap that were
// read, and not within maxAge.
func (a *Aggregator) milestoneReadsOlderThan(ctx context.Context, store MilestoneStore, snap Snapshot, forge Forge, maxAge time.Duration) []string {
	reads, err := store.MilestoneReads(ctx)
	if err != nil {
		slog.Warn("milestones reread: could not list what was read", "error", err)

		return nil
	}
	now := a.now()
	var due []string
	for _, r := range reads {
		if r.Forge == forge && !r.ReadAt.IsZero() && now.Sub(r.ReadAt) >= maxAge &&
			slices.ContainsFunc(snap.Repos, func(repo Repo) bool { return repo.Forge == forge && repo.FullName == r.Repo }) {
			due = append(due, r.Repo)
		}
	}

	return due
}

// sharedReads lets overlapping callers of one key share a single run.
type sharedReads struct {
	mu       sync.Mutex
	running  map[string]*sharedRead
	finished map[string]sharedEnd
}

type sharedRead struct {
	done chan struct{}
	ok   bool
}

// sharedEnd is when the last run of a key ended, and whether it succeeded.
type sharedEnd struct {
	at time.Time
	ok bool
}

// failedWithin says the last run of key failed less than within ago.
func (g *sharedReads) failedWithin(key string, within time.Duration) bool {
	g.mu.Lock()
	defer g.mu.Unlock()
	end, ok := g.finished[key]

	return ok && !end.ok && time.Since(end.at) < within
}

// do runs fn unless a call with the same key is running, then waits for that
// one, and returns what it returned. A caller that came in before the last run
// of its key ended has that run's answer already, so it doesn't start another.
func (g *sharedReads) do(key string, entered time.Time, fn func() bool) bool {
	g.mu.Lock()
	if end, ok := g.finished[key]; ok && !end.at.Before(entered) {
		g.mu.Unlock()

		return end.ok
	}
	if r, running := g.running[key]; running {
		g.mu.Unlock()
		<-r.done

		return r.ok
	}
	if g.running == nil {
		g.running, g.finished = map[string]*sharedRead{}, map[string]sharedEnd{}
	}
	r := &sharedRead{done: make(chan struct{})}
	g.running[key] = r
	g.mu.Unlock()

	defer func() {
		g.mu.Lock()
		delete(g.running, key)
		g.finished[key] = sharedEnd{at: time.Now(), ok: r.ok}
		g.mu.Unlock()
		close(r.done)
	}()
	r.ok = fn()

	return r.ok
}

// milestoneListerFor is the source that drives forge, when it can list
// milestones.
func (a *Aggregator) milestoneListerFor(forge Forge) (MilestoneLister, bool) {
	lister, ok := a.sourceFor(forge).(MilestoneLister)

	return lister, ok && lister.ReadsMilestones()
}

// RunMilestoneBackfill reads the milestones of each repository that is due:
// once the first refresh has said which there are, then every interval, and
// at once when a delivery marks one stale.
func (a *Aggregator) RunMilestoneBackfill(ctx context.Context, store MilestoneStore, interval time.Duration) {
	a.WaitFirstRefresh(ctx, 2*time.Minute)
	wait := time.Minute
	for ctx.Err() == nil {
		next := interval
		if unread, waiting := a.BackfillMilestones(ctx, store); unread > 0 || waiting {
			next = min(wait, interval)
			// Capped, or enough failing passes overflow it into no wait.
			wait = min(next*2, interval)
			if waiting && unread == 0 {
				next = min(MilestoneStaleGap, interval)
			}
		} else {
			wait = time.Minute
		}
		select {
		case <-ctx.Done():
			return
		case <-a.milestonesDue:
		case <-time.After(next):
		}
	}
}

// MilestonesChanged wakes the milestones read, for a delivery that marked a
// repository's list stale.
func (a *Aggregator) MilestonesChanged() {
	select {
	case a.milestonesDue <- struct{}{}:
	default:
	}
}
