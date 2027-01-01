package dashboard

import (
	"slices"
	"time"
)

// repoDeleted is a forge saying a repository no longer exists. seq is the
// newest read begun by then.
type repoDeleted struct {
	key repoKey
	seq uint64
}

func (c repoDeleted) whileBehind(map[Forge]uint64) change { return c }
func (c repoDeleted) whileOpen(map[Forge]uint64) change   { return c }

// deletedRepo is since when a deleted repository is held off the board: seq as
// repoDeleted has it, at for the settle window. An archived one is held the same
// way, until an unarchive.
type deletedRepo struct {
	seq      uint64
	at       time.Time
	archived bool
}

// dropRepo takes a deleted repository's rows off the board and tells
// subscribers, rather than leaving them there until a full refresh ends (#9210).
func (a *Aggregator) dropRepo(forge Forge, repo string) {
	a.mu.Lock()
	next, _ := apply(a.board, repoDeleted{key: repoKey{forge, repo}, seq: a.currentSeq()}, time.Now())
	a.board = next
	a.mu.Unlock()

	a.notify(next.snap)
}

func (b *board) applyRepoDeleted(c repoDeleted, at time.Time) bool {
	b.deleted[c.key] = deletedRepo{seq: c.seq, at: at}
	b.snap.GeneratedAt = at.UTC()

	return true
}

// keepDeletedOff takes the deleted repositories' rows out of what c wrote. A
// read begun before the deletion listed the repository while it was there, and
// the forge can go on listing it for a moment, so a hold ends only with a read
// begun after it, past settleWindow, with no older read of that forge still to
// answer. A repository listed after that is a new one of the same name.
func (b *board) keepDeletedOff(c change, at time.Time) {
	if len(b.deleted) == 0 {
		return
	}

	seq, waiting, isRead := readOf(c)
	for key, held := range b.deleted {
		oldest, older := waiting[key.forge]
		if isRead && seq > held.seq && at.Sub(held.at) > b.settleWindow && (!older || oldest > held.seq) {
			delete(b.deleted, key)
		}
	}

	gone := func(forge Forge, repo string) bool {
		_, ok := b.deleted[repoKey{forge, repo}]

		return ok
	}
	// Cloned first: a reader may hold the slices.
	b.snap.PullRequests = slices.DeleteFunc(slices.Clone(b.snap.PullRequests), func(p PullRequest) bool { return gone(p.Forge, p.Repo) })
	b.snap.Issues = slices.DeleteFunc(slices.Clone(b.snap.Issues), func(i Issue) bool { return gone(i.Forge, i.Repo) })
	b.snap.Repos = slices.DeleteFunc(slices.Clone(b.snap.Repos), func(r Repo) bool { return gone(r.Forge, r.FullName) })
	b.snap.MainBranches = slices.DeleteFunc(slices.Clone(b.snap.MainBranches), func(m MainBranch) bool { return gone(m.Forge, m.FullName) })
}

// readOf is the number of the read c brings, the oldest read of each forge
// still to answer, and whether c is a read at all.
func readOf(c change) (seq uint64, waiting map[Forge]uint64, ok bool) {
	switch c := c.(type) {
	case fullRead:
		return c.seq, oldestOf(c.behind, c.open), true
	case lateRead:
		return c.seq, oldestOf(c.behind, c.open), true
	case repoRead:
		return c.seq, oldestOf(c.behind, c.open), true
	case pollRead:
		return c.seq, oldestOf(c.behind, c.open), true
	case branchRead:
		return c.seq, oldestOf(c.behind, c.open), true
	default:
		return 0, nil, false
	}
}
