package dashboard

import (
	"context"
	"log/slog"
	"slices"
	"strings"
	"time"

	"github.com/alrayyes/forge-dashboard/internal/apistats"
)

// releaseFailureLimit is how many reads in a row may fail before a pass gives
// up on a forge: by then the forge itself is the likely cause.
const releaseFailureLimit = 3

// ReleaseLister is an optional capability: a source that can list every
// release and pre-release a repository has published, drafts left out.
type ReleaseLister interface {
	ReadsReleases() bool
	ListReleases(ctx context.Context, owner, name string) ([]PublishedRelease, error)
}

// releaseListingClient is a forge client that can list releases.
type releaseListingClient interface {
	ListReleases(ctx context.Context, owner, name string) ([]PublishedRelease, error)
}

// ReleaseRead is where the reading of one repository's releases stands.
type ReleaseRead struct {
	Forge Forge
	Repo  string
	// ReadAt is when the list was last known to be right; zero until read.
	ReadAt time.Time
	Failed bool
}

// ReleaseStore keeps the releases list across restarts.
type ReleaseStore interface {
	ReleaseReads(ctx context.Context) ([]ReleaseRead, error)
	StartReleaseRead(ctx context.Context, forge Forge, repo string) error
	SaveReleaseRead(ctx context.Context, forge Forge, repo string, releases []PublishedRelease, at time.Time) error
	FailReleaseRead(ctx context.Context, forge Forge, repo string) error
}

// BackfillReleases reads the releases of every repository store holds none
// for yet. A repository is read once; deliveries keep it up to date after
// that. It reports how many are still unread.
func (a *Aggregator) BackfillReleases(ctx context.Context, store ReleaseStore) int {
	reads, err := store.ReleaseReads(ctx)
	if err != nil {
		slog.Warn("releases backfill: could not list what was read", "error", err)

		return 1
	}
	state := map[releaseRepo]ReleaseRead{}
	for _, r := range reads {
		state[releaseRepo{r.Forge, r.Repo}] = r
	}

	ctx = apistats.WithKind(ctx, apistats.KindDetails)
	unread := 0
	for _, src := range a.sources {
		lister, ok := src.(ReleaseLister)
		if !ok || !lister.ReadsReleases() {
			continue
		}
		unread += a.backfillForge(ctx, store, src.Forge(), lister, state)
	}

	return unread
}

// pendingReleaseRepos lists a forge's unread repositories, the ones never
// tried before the ones that failed, so one bad repository can't hold back
// the rest.
func (a *Aggregator) pendingReleaseRepos(forge Forge, state map[releaseRepo]ReleaseRead) []string {
	var pending []string
	for _, repo := range a.Get().Repos {
		if repo.Forge == forge && state[releaseRepo{forge, repo.FullName}].ReadAt.IsZero() {
			pending = append(pending, repo.FullName)
		}
	}
	slices.SortStableFunc(pending, func(x, y string) int {
		failed := func(repo string) int {
			if state[releaseRepo{forge, repo}].Failed {
				return 1
			}

			return 0
		}

		return failed(x) - failed(y)
	})

	return pending
}

func (a *Aggregator) backfillForge(ctx context.Context, store ReleaseStore, forge Forge, lister ReleaseLister, state map[releaseRepo]ReleaseRead) int {
	pending := a.pendingReleaseRepos(forge, state)
	unread, failures := len(pending), 0
	for _, repo := range pending {
		owner, name, ok := strings.Cut(repo, "/")
		if !ok || failures >= releaseFailureLimit || ctx.Err() != nil {
			break
		}
		if _, held := a.holdFor(a.Get(), forge, owner, name, apistats.KindDetails); held {
			continue
		}
		if a.readReleases(ctx, store, forge, repo, lister, owner, name) {
			unread, failures = unread-1, 0
		} else {
			failures++
		}
	}

	return unread
}

func (a *Aggregator) readReleases(ctx context.Context, store ReleaseStore, forge Forge, repo string, lister ReleaseLister, owner, name string) bool {
	if err := store.StartReleaseRead(ctx, forge, repo); err != nil {
		slog.Warn("releases backfill: could not start", "forge", forge, "error", err)

		return false
	}
	releases, err := lister.ListReleases(ctx, owner, name)
	if err != nil {
		slog.Warn("releases backfill: could not read a repository", "forge", forge, "error", err)
		if err := store.FailReleaseRead(ctx, forge, repo); err != nil {
			slog.Warn("releases backfill: could not note the failure", "forge", forge, "error", err)
		}

		return false
	}
	if err := store.SaveReleaseRead(ctx, forge, repo, releases, time.Now()); err != nil {
		slog.Warn("releases backfill: could not save", "forge", forge, "error", err)

		return false
	}

	return true
}

// RunReleaseBackfill reads the releases of each repository not read yet: once
// the first refresh has said which there are, then every interval, so a
// repository added later or one that failed is read too.
func (a *Aggregator) RunReleaseBackfill(ctx context.Context, store ReleaseStore, interval time.Duration) {
	a.WaitFirstRefresh(ctx, 2*time.Minute)
	wait := time.Minute
	for ctx.Err() == nil {
		next := interval
		if a.BackfillReleases(ctx, store) > 0 {
			next = min(wait, interval)
			// Capped, or enough failing passes overflow it into no wait.
			wait = min(next*2, interval)
		} else {
			wait = time.Minute
		}
		select {
		case <-ctx.Done():
			return
		case <-time.After(next):
		}
	}
}
