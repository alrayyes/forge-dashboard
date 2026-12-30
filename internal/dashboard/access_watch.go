package dashboard

import (
	"context"
	"errors"
	"log/slog"
	"slices"
	"strings"
	"sync"
	"time"

	"github.com/alrayyes/forge-dashboard/internal/apistats"
)

// ErrAccessUnavailable is what an AccessReader returns when the forge won't
// say who can reach a repository: the account isn't its owner or an admin, or
// the repository is gone. There is nothing to draw and nothing wrong to
// report.
var ErrAccessUnavailable = errors.New("dashboard: the forge won't list this repository's access")

// AccessKey is a deploy key as a read says it. Key material and fingerprints
// have no field here, so none can be kept or served.
type AccessKey struct {
	// ID is the forge's own identifier for the key.
	ID       string
	Title    string
	CanWrite bool
}

// RepoAccess is who can reach one repository besides its owner, as the forge
// lists it.
type RepoAccess struct {
	// Visibility is what the repository is now. Empty leaves the board's.
	Visibility    Visibility
	Keys          []AccessKey
	Collaborators []string
}

// AccessReader is a Source that can list a repository's deploy keys and
// collaborators. A forge that sends an event for each (GitHub) has no use for
// one.
type AccessReader interface {
	ReadRepoAccess(ctx context.Context, owner, name string) (RepoAccess, error)
}

// AccessBaseline is what the last good read of a repository said, kept so the
// next read can tell what is new. It holds key IDs and logins, nothing a key
// is made of.
type AccessBaseline struct {
	Visibility    Visibility
	KeyIDs        []string
	Collaborators []string
}

// AccessWatchStore keeps the baselines and the lines a read raises or clears.
type AccessWatchStore interface {
	// AccessBaseline is false when the repository has never been read.
	AccessBaseline(ctx context.Context, forge Forge, repo string) (AccessBaseline, bool, error)
	SaveAccessBaseline(ctx context.Context, forge Forge, repo string, b AccessBaseline) error
	RecordAccessChange(ctx context.Context, c AccessChange) error
	RemoveAccessChange(ctx context.Context, id string) error
}

// accessWatchEvery is how often a refresh reads Forgejo's access lists. Forgejo
// sends no event for any of them, so a read is the only way to see a change.
const accessWatchEvery = time.Hour

// accessWatchTimeout bounds one pass over every repository.
const accessWatchTimeout = 10 * time.Minute

type accessWatch struct {
	store   AccessWatchStore
	last    int64
	mu      sync.Mutex
	running bool
	wg      sync.WaitGroup

	// stopped ends, and halt ends it, once the sources are replaced.
	stopped context.Context
	halt    context.CancelFunc
	gate    *accessGate
}

// accessGate is shared by every Aggregator of a Service, so a hold also covers
// one built while it lasts.
type accessGate struct {
	// writing is held over one repository's writes, so a stop or a hold can't
	// return in the middle of them.
	writing sync.Mutex

	mu    sync.Mutex
	holds int
	// open ends, and shut ends it, when a hold starts.
	open context.Context
	shut context.CancelFunc
}

func newAccessGate() *accessGate {
	g := &accessGate{}
	g.open, g.shut = context.WithCancel(context.Background())

	return g
}

// pass is the context a pass starting now runs under, and false while held.
func (g *accessGate) pass() (context.Context, bool) {
	g.mu.Lock()
	defer g.mu.Unlock()

	return g.open, g.holds == 0
}

// hold ends the passes in flight and lets none start until release is called.
func (g *accessGate) hold() (release func()) {
	g.writing.Lock()
	defer g.writing.Unlock()
	g.mu.Lock()
	defer g.mu.Unlock()
	g.holds++
	g.shut()

	return sync.OnceFunc(func() {
		g.mu.Lock()
		defer g.mu.Unlock()
		g.holds--
		if g.holds == 0 {
			g.open, g.shut = context.WithCancel(context.Background())
		}
	})
}

// WithAccessWatch has a full refresh read each Forgejo repository's deploy
// keys, collaborators and visibility, at most once an hour, and raise a line
// for what is new since the last read. The first good read of a repository
// only sets its baseline, so what was already there raises nothing.
func WithAccessWatch(store AccessWatchStore) AggregatorOption {
	return func(a *Aggregator) {
		w := &accessWatch{store: store, gate: newAccessGate()}
		w.stopped, w.halt = context.WithCancel(context.Background())
		a.accessWatch = w
	}
}

// stop cancels the pass in flight. Nothing is read or written after it returns,
// but for a read already sent.
func (w *accessWatch) stop() {
	w.gate.writing.Lock()
	defer w.gate.writing.Unlock()
	w.halt()
}

// WaitAccessWatch blocks until a read in flight has finished.
func (a *Aggregator) WaitAccessWatch() {
	if w := a.accessWatch; w != nil {
		w.wg.Wait()
	}
}

// accessReader is the Forgejo source that can list access, when its forge is
// serving reads.
func (a *Aggregator) accessReader(snap Snapshot) (AccessReader, bool) {
	if !healthyForges(snap)[ForgeForgejo] {
		return nil, false
	}
	for _, src := range a.sources {
		if r, ok := src.(AccessReader); ok && src.Forge() == ForgeForgejo {
			return r, true
		}
	}

	return nil, false
}

// claim reports whether a pass may start at now, and marks it started if so:
// one at a time, and not within accessWatchEvery of the last.
func (w *accessWatch) claim(now time.Time) bool {
	w.mu.Lock()
	defer w.mu.Unlock()
	if w.running || (w.last != 0 && now.Sub(time.Unix(0, w.last)) < accessWatchEvery) {
		return false
	}
	w.running, w.last = true, now.UnixNano()

	return true
}

// release ends a pass. One a hold cut short is due again at once.
func (w *accessWatch) release(open context.Context) {
	w.mu.Lock()
	defer w.mu.Unlock()
	w.running = false
	if open.Err() != nil {
		w.last = 0
	}
}

// ReadAccess starts the hourly access read over the last snapshot, where it is
// due. A refresh starts it too, but scheduled refreshes rest while no page is
// open, and a notification is for exactly then.
func (a *Aggregator) ReadAccess(ctx context.Context) {
	a.startAccessWatch(ctx, a.Get())
}

// startAccessWatch hands the pass to its own goroutine, so a refresh never
// waits on a forge's access lists, and runs one at a time.
func (a *Aggregator) startAccessWatch(ctx context.Context, snap Snapshot) {
	w := a.accessWatch
	if w == nil || len(snap.Repos) == 0 || w.stopped.Err() != nil {
		return
	}
	reader, ok := a.accessReader(snap)
	if !ok {
		return
	}
	open, ok := w.gate.pass()
	if !ok {
		return
	}
	now := a.now()
	if !w.claim(now) {
		return
	}

	end := a.work.begin()
	ctx, cancel := context.WithTimeout(context.WithoutCancel(ctx), accessWatchTimeout)
	stop := a.work.cancelOnStop(cancel)
	replaced := context.AfterFunc(w.stopped, cancel)
	held := context.AfterFunc(open, cancel)
	w.wg.Go(func() {
		defer end()
		defer stop()
		defer replaced()
		defer held()
		defer cancel()
		defer w.release(open)
		ctx = apistats.WithKind(ctx, apistats.KindAdvisories)
		for _, repo := range snap.Repos {
			if repo.Forge != ForgeForgejo || ctx.Err() != nil || w.stopped.Err() != nil || open.Err() != nil {
				continue
			}
			a.watchRepoAccess(ctx, open, reader, repo, now)
		}
	})
}

// watchRepoAccess reads one repository and stores what changed. A failed read
// or store leaves the baseline as it was, so the next pass looks again. It
// logs counts and the error, never a title or an account name.
func (a *Aggregator) watchRepoAccess(ctx, open context.Context, r AccessReader, repo Repo, now time.Time) {
	owner, name, ok := strings.Cut(repo.FullName, "/")
	if !ok {
		return
	}
	store := a.accessWatch.store
	prev, seen, err := store.AccessBaseline(ctx, repo.Forge, repo.FullName)
	if err != nil {
		slog.Warn("could not load an access baseline", "forge", repo.Forge, "repo", repo.FullName, "error", err)

		return
	}
	access, err := r.ReadRepoAccess(ctx, owner, name)
	if err != nil {
		if !errors.Is(err, ErrAccessUnavailable) {
			slog.Warn("could not read a repository's access", "forge", repo.Forge, "repo", repo.FullName, "error", err)
		}

		return
	}

	// Publishes once the lock is free: nothing else puts a stored change on
	// the stream.
	changed := false
	defer func() {
		if changed {
			a.Republish()
		}
	}()
	a.accessWatch.gate.writing.Lock()
	defer a.accessWatch.gate.writing.Unlock()
	if a.accessWatch.stopped.Err() != nil || open.Err() != nil {
		return
	}
	diff := DiffAccess(repo, prev, seen, access, now)
	// Set before the writes: one that fails part way has still stored the rest.
	changed = len(diff.New)+len(diff.Gone) > 0
	if err := applyAccessDiff(ctx, store, diff); err != nil {
		slog.Warn("storing an access change failed", "forge", repo.Forge, "repo", repo.FullName, "error", err)

		return
	}
	if err := store.SaveAccessBaseline(ctx, repo.Forge, repo.FullName, diff.Next); err != nil {
		slog.Warn("could not save an access baseline", "forge", repo.Forge, "repo", repo.FullName, "error", err)
	}
}

func applyAccessDiff(ctx context.Context, store AccessWatchStore, diff AccessDiff) error {
	for _, id := range diff.Gone {
		if err := store.RemoveAccessChange(ctx, id); err != nil {
			return err //nolint:wrapcheck // the caller logs it with the repository
		}
	}
	for _, c := range diff.New {
		if err := store.RecordAccessChange(ctx, c); err != nil {
			return err //nolint:wrapcheck // the caller logs it with the repository
		}
	}

	return nil
}

// AccessDiff is what one read changes: the lines to raise, the IDs of the
// lines whose access is gone, and the baseline to keep.
type AccessDiff struct {
	New  []AccessChange
	Gone []string
	Next AccessBaseline
}

// DiffAccess compares a read with the last baseline. A repository never read
// before (seen is false) raises nothing, since what is there now is what the
// owner already had. A repository made public is news only from private or
// internal; a visibility the forge didn't state keeps the last known one.
func DiffAccess(repo Repo, prev AccessBaseline, seen bool, access RepoAccess, at time.Time) AccessDiff {
	next := AccessBaseline{Visibility: access.Visibility, Collaborators: slices.Clone(access.Collaborators)}
	if next.Visibility == "" {
		next.Visibility = repo.Visibility
	}
	if next.Visibility == "" {
		next.Visibility = prev.Visibility
	}
	for _, k := range access.Keys {
		next.KeyIDs = append(next.KeyIDs, k.ID)
	}
	out := AccessDiff{Next: next}
	if !seen {
		return out
	}

	d := accessDiffer{repo: repo, at: at, base: strings.TrimRight(repo.URL, "/")}
	for _, k := range access.Keys {
		if !slices.Contains(prev.KeyIDs, k.ID) {
			c := d.change(AccessDeployKey, k.ID, "/settings/keys")
			c.Subject, c.CanWrite = k.Title, k.CanWrite
			out.New = append(out.New, c)
		}
	}
	for _, login := range access.Collaborators {
		if !slices.Contains(prev.Collaborators, login) {
			c := d.change(AccessCollaborator, login, "/settings/collaboration")
			c.Subject = login
			out.New = append(out.New, c)
		}
	}
	out.Gone = append(out.Gone, d.gone(AccessDeployKey, prev.KeyIDs, next.KeyIDs)...)
	out.Gone = append(out.Gone, d.gone(AccessCollaborator, prev.Collaborators, access.Collaborators)...)

	public := d.change(AccessPublic, "", "/settings")
	switch {
	case next.Visibility == VisibilityPublic && narrower(prev.Visibility):
		out.New = append(out.New, public)
	case prev.Visibility == VisibilityPublic && narrower(next.Visibility):
		out.Gone = append(out.Gone, public.ID)
	}
	SortAccessChanges(out.New)

	return out
}

// accessDiffer builds the lines of one repository's diff.
type accessDiffer struct {
	repo Repo
	at   time.Time
	base string
}

func (d accessDiffer) change(kind AccessChangeKind, ref, page string) AccessChange {
	return AccessChange{
		ID: AccessChangeID(d.repo.Forge, d.repo.FullName, kind, ref), Forge: d.repo.Forge,
		Repo: d.repo.FullName, Kind: kind, At: d.at, URL: d.base + page,
	}
}

// gone is the IDs of the lines for refs that were listed before and aren't now.
func (d accessDiffer) gone(kind AccessChangeKind, before, now []string) []string {
	var ids []string
	for _, ref := range before {
		if !slices.Contains(now, ref) {
			ids = append(ids, d.change(kind, ref, "").ID)
		}
	}

	return ids
}

// narrower is a visibility that isn't open to everyone.
func narrower(v Visibility) bool { return v == VisibilityPrivate || v == VisibilityInternal }
