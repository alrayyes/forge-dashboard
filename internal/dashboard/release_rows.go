package dashboard

import (
	"context"
	"log/slog"
	"slices"
	"time"
)

// storedReleaseRows is an optional capability: a forge whose default-branch
// read brings no latest release, so its rows take it from the releases the
// ReleaseStore keeps. That costs no read beyond the releases list's own.
type storedReleaseRows interface{ RowsTakeStoredReleases() bool }

// releasesStored is what the releases store says about the forges whose rows
// take their latest release from it. Neither field is edited once set.
type releasesStored struct {
	forges []Forge
	latest map[releaseRepo]MainBranchRelease
}

func (c releasesStored) whileBehind(map[Forge]uint64) change { return c }

func (c releasesStored) whileOpen(map[Forge]uint64) change { return c }

// showStoredReleases puts the stored latest release on the rows of the forges
// that take it from the store, over whatever a read or a cached snapshot left
// there, and reports whether a row changed. Until the store has been read it
// leaves the rows alone.
func (b *board) showStoredReleases() bool {
	var rows []MainBranch
	for i, row := range b.snap.MainBranches {
		if !slices.Contains(b.stored.forges, row.Forge) {
			continue
		}
		var want *MainBranchRelease
		if r, ok := b.stored.latest[releaseRepo{row.Forge, row.FullName}]; ok {
			want = &r
		}
		if got := row.LatestRelease; got == want || (got != nil && want != nil && *got == *want) {
			continue
		}
		if rows == nil {
			rows = slices.Clone(b.snap.MainBranches)
		}
		rows[i].LatestRelease = want
	}
	if rows == nil {
		return false
	}
	b.snap.MainBranches = rows

	return true
}

// latestPublished is each repository's newest release that isn't a pre-release.
func latestPublished(releases []PublishedRelease) map[releaseRepo]MainBranchRelease {
	latest := map[releaseRepo]MainBranchRelease{}
	for _, r := range markLatest(releases) {
		if r.Latest {
			latest[releaseRepo{r.Forge, r.Repo}] = MainBranchRelease{Tag: r.Tag, URL: r.URL}
		}
	}

	return latest
}

// takesStoredReleases says whether forge's rows take their latest release from
// the releases store.
func (a *Aggregator) takesStoredReleases(forge Forge) bool {
	for _, src := range a.sources {
		if s, ok := src.(storedReleaseRows); ok && src.Forge() == forge {
			return s.RowsTakeStoredReleases()
		}
	}

	return false
}

// ShowStoredReleases brings the latest release on the rows of the forges that
// take it from store up to date with it, and publishes if a row changed. It
// asks no forge anything.
func (a *Aggregator) ShowStoredReleases(ctx context.Context, store ReleaseStore) {
	// Held from the read to the apply, so an older list can't land last.
	a.storedReleasesMu.Lock()
	defer a.storedReleasesMu.Unlock()

	releases, err := store.Releases(ctx)
	if err != nil {
		slog.Warn("could not read the stored releases for the rows", "error", err)

		return
	}
	shipped := IndexShipped(releases)
	a.shipped.Store(&shipped)

	var forges []Forge
	for _, src := range a.sources {
		if a.takesStoredReleases(src.Forge()) {
			forges = append(forges, src.Forge())
		}
	}
	if len(forges) == 0 {
		return
	}
	a.mu.Lock()
	next, eff := apply(a.board, releasesStored{forges: forges, latest: latestPublished(releases)}, time.Now())
	a.board = next
	a.mu.Unlock()

	if eff.wrote {
		a.publish(ctx, next.snap)
	}
}

// Shipped is the index of which releases name which items, as of the last time
// the stored releases were read. Empty until then. It is the one place the
// pairs are worked out: a row and a dialog both ask it, and never read the
// releases themselves.
func (a *Aggregator) Shipped() ShippedIndex {
	if index := a.shipped.Load(); index != nil {
		return *index
	}

	return ShippedIndex{}
}
