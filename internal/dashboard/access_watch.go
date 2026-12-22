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
}

// WithAccessWatch has a full refresh read each Forgejo repository's deploy
// keys, collaborators and visibility, at most once an hour, and raise a line
// for what is new since the last read. The first good read of a repository
// only sets its baseline, so what was already there raises nothing.
func WithAccessWatch(store AccessWatchStore) AggregatorOption {
	return func(a *Aggregator) { a.accessWatch = &accessWatch{store: store} }
}

// WaitAccessWatch blocks until a read in flight has finished.
func (a *Aggregator) WaitAccessWatch() {
	if w := a.accessWatch; w != nil {
		w.wg.Wait()
	}
}

// startAccessWatch hands the pass to its own goroutine, so a refresh never
// waits on a forge's access lists, and runs one at a time.
func (a *Aggregator) startAccessWatch(ctx context.Context, snap Snapshot) {
	w := a.accessWatch
	if w == nil || len(snap.Repos) == 0 {
		return
	}
	healthy := healthyForges(snap)
	var readers []AccessReader
	for _, src := range a.sources {
		if r, ok := src.(AccessReader); ok && src.Forge() == ForgeForgejo && healthy[src.Forge()] {
			readers = append(readers, r)
		}
	}
	if len(readers) == 0 {
		return
	}
	now := a.now()
	w.mu.Lock()
	if w.running || (w.last != 0 && now.Sub(time.Unix(0, w.last)) < accessWatchEvery) {
		w.mu.Unlock()

		return
	}
	w.running, w.last = true, now.UnixNano()
	w.mu.Unlock()

	end := a.work.begin()
	ctx, cancel := context.WithTimeout(context.WithoutCancel(ctx), accessWatchTimeout)
	stop := a.work.cancelOnStop(cancel)
	w.wg.Go(func() {
		defer end()
		defer stop()
		defer cancel()
		defer func() {
			w.mu.Lock()
			w.running = false
			w.mu.Unlock()
		}()
		ctx = apistats.WithKind(ctx, apistats.KindAdvisories)
		for _, repo := range snap.Repos {
			if repo.Forge != ForgeForgejo || ctx.Err() != nil {
				continue
			}
			owner, name, ok := strings.Cut(repo.FullName, "/")
			if !ok {
				continue
			}
			for _, r := range readers {
				if a.watchRepoAccess(ctx, r, repo, owner, name, now) {
					break
				}
			}
		}
	})
}

// watchRepoAccess reads one repository and stores what changed. It reports
// whether the repository was dealt with, so the next reader isn't asked. It
// logs counts and the error, never a title or an account name.
func (a *Aggregator) watchRepoAccess(ctx context.Context, r AccessReader, repo Repo, owner, name string, now time.Time) bool {
	store := a.accessWatch.store
	prev, seen, err := store.AccessBaseline(ctx, repo.Forge, repo.FullName)
	if err != nil {
		slog.Warn("could not load an access baseline", "forge", repo.Forge, "repo", repo.FullName, "error", err)

		return true
	}
	access, err := r.ReadRepoAccess(ctx, owner, name)
	if err != nil {
		if !errors.Is(err, ErrAccessUnavailable) {
			slog.Warn("could not read a repository's access", "forge", repo.Forge, "repo", repo.FullName, "error", err)
		}

		return true
	}

	diff := DiffAccess(repo, prev, seen, access, now)
	for _, id := range diff.Gone {
		if err := store.RemoveAccessChange(ctx, id); err != nil {
			slog.Warn("forgetting an access change failed", "forge", repo.Forge, "repo", repo.FullName, "error", err)

			return true
		}
	}
	for _, c := range diff.New {
		if err := store.RecordAccessChange(ctx, c); err != nil {
			slog.Warn("storing an access change failed", "forge", repo.Forge, "repo", repo.FullName, "error", err)

			return true
		}
	}
	if err := store.SaveAccessBaseline(ctx, repo.Forge, repo.FullName, diff.Next); err != nil {
		slog.Warn("could not save an access baseline", "forge", repo.Forge, "repo", repo.FullName, "error", err)
	}

	return true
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
	next := AccessBaseline{Visibility: repo.Visibility, Collaborators: slices.Clone(access.Collaborators)}
	if next.Visibility == "" {
		next.Visibility = prev.Visibility
	}
	for _, k := range access.Keys {
		next.KeyIDs = append(next.KeyIDs, k.ID)
	}
	var out AccessDiff
	out.Next = next
	if !seen {
		return out
	}

	base := strings.TrimRight(repo.URL, "/")
	for _, k := range access.Keys {
		if !slices.Contains(prev.KeyIDs, k.ID) {
			out.New = append(out.New, AccessChange{
				ID: AccessChangeID(repo.Forge, repo.FullName, AccessDeployKey, k.ID), Forge: repo.Forge,
				Repo: repo.FullName, Kind: AccessDeployKey, Subject: k.Title, CanWrite: k.CanWrite,
				At: at, URL: base + "/settings/keys",
			})
		}
	}
	for _, id := range prev.KeyIDs {
		if !slices.Contains(next.KeyIDs, id) {
			out.Gone = append(out.Gone, AccessChangeID(repo.Forge, repo.FullName, AccessDeployKey, id))
		}
	}
	for _, login := range access.Collaborators {
		if !slices.Contains(prev.Collaborators, login) {
			out.New = append(out.New, AccessChange{
				ID: AccessChangeID(repo.Forge, repo.FullName, AccessCollaborator, login), Forge: repo.Forge,
				Repo: repo.FullName, Kind: AccessCollaborator, Subject: login,
				At: at, URL: base + "/settings/collaboration",
			})
		}
	}
	for _, login := range prev.Collaborators {
		if !slices.Contains(access.Collaborators, login) {
			out.Gone = append(out.Gone, AccessChangeID(repo.Forge, repo.FullName, AccessCollaborator, login))
		}
	}

	publicID := AccessChangeID(repo.Forge, repo.FullName, AccessPublic, "")
	switch {
	case next.Visibility == VisibilityPublic && (prev.Visibility == VisibilityPrivate || prev.Visibility == VisibilityInternal):
		out.New = append(out.New, AccessChange{
			ID: publicID, Forge: repo.Forge, Repo: repo.FullName, Kind: AccessPublic, At: at, URL: base + "/settings",
		})
	case prev.Visibility == VisibilityPublic && (next.Visibility == VisibilityPrivate || next.Visibility == VisibilityInternal):
		out.Gone = append(out.Gone, publicID)
	}
	SortAccessChanges(out.New)

	return out
}
