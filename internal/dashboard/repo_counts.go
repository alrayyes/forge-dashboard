package dashboard

import (
	"slices"
	"time"
)

// RepoCounts is what a delivery says of a repository's star and fork counts.
// A nil one isn't stated.
type RepoCounts struct {
	Stars, Forks *int
}

// Stated counts go on the repository's row at once, with no comparison against
// reads first: a wrong number costs nothing and the next read replaces it. No
// fetch follows, since a scoped read doesn't list repositories.

// statedCounts is the counts shown from deliveries, and the number of the newest
// read begun by then. No read that old may change them back.
type statedCounts struct {
	counts RepoCounts
	seq    uint64
}

// countsStated is a delivery's counts reaching the board.
type countsStated struct {
	key    repoKey
	counts RepoCounts
	seq    uint64
}

func (c countsStated) whileBehind(map[Forge]uint64) change { return c }
func (c countsStated) whileOpen(map[Forge]uint64) change   { return c }

// stateCounts puts c's counts, when it states any, on the board.
func (a *Aggregator) stateCounts(c RepoChange) {
	if c.Counts == nil {
		return
	}

	a.mu.Lock()
	next, eff := apply(a.board, countsStated{key: repoKey{c.Forge, c.Repo}, counts: *c.Counts, seq: a.currentSeq()}, time.Now())
	a.board = next
	a.mu.Unlock()

	if eff.wrote {
		a.notify(next.snap)
	}
}

func (b *board) applyCounts(c countsStated) effects {
	held := b.statedCounts[c.key].counts
	if c.counts.Stars != nil {
		held.Stars = c.counts.Stars
	}
	if c.counts.Forks != nil {
		held.Forks = c.counts.Forks
	}
	b.statedCounts[c.key] = statedCounts{held, c.seq}

	return effects{wrote: b.showCounts(c.key, held)}
}

// showCounts writes counts on a repository's row and says whether that changed
// it.
func (b *board) showCounts(key repoKey, counts RepoCounts) bool {
	i := slices.IndexFunc(b.snap.Repos, func(r Repo) bool { return r.Forge == key.forge && r.FullName == key.repo })
	if i < 0 {
		return false
	}
	row := b.snap.Repos[i]
	if counts.Stars != nil {
		row.Stars = *counts.Stars
	}
	if counts.Forks != nil {
		row.Forks = *counts.Forks
	}
	if row.Stars == b.snap.Repos[i].Stars && row.Forks == b.snap.Repos[i].Forks {
		return false
	}
	b.snap.Repos = slices.Clone(b.snap.Repos)
	b.snap.Repos[i] = row

	return true
}

// keepStatedCounts puts back what deliveries stated over the rows of a full or
// late read numbered seq that began before them, and forgets what a read of its
// forge begun afterwards has now answered.
func (b *board) keepStatedCounts(seq uint64, readForges map[Forge]bool) {
	for key, stated := range b.statedCounts {
		switch {
		case seq <= stated.seq:
			b.showCounts(key, stated.counts)
		case readForges[key.forge]:
			delete(b.statedCounts, key)
		}
	}
}
