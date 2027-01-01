package dashboard

import (
	"slices"
	"time"
)

// A delivery that archives a repository states that the forge's listing will no
// longer have it, since archived repositories are not tracked. It is remembered
// and compared with the next complete read of the forge that began after it. An
// unarchive says nothing to compare, because a repository can be unlisted for
// other reasons; it only ends the archive.
//
// Once the record proves a forge's archives, one also takes the repository off
// the board at once, held off as a deleted one is (keepDeletedOff), so nothing
// is read for it.

// noteArchive remembers an archive, one per repository, and forgets it on an
// unarchive. Only a repository the board lists counts: any read agrees that
// another is gone, which proves nothing. That also drops a redelivery once the
// repository has left.
func (b *board) noteArchive(c factArrived, at time.Time) {
	f := c.fact
	same := func(p pendingFact) bool {
		return p.fact.Kind == FactArchived && p.fact.Forge == f.Forge && p.fact.Repo == f.Repo
	}
	switch f.Kind {
	case FactUnarchived:
		b.pending = slices.DeleteFunc(slices.Clone(b.pending), same)
	case FactArchived:
		if slices.ContainsFunc(b.snap.Repos, func(r Repo) bool { return r.Forge == f.Forge && r.FullName == f.Repo }) {
			b.keepPending(c, at, same)
		}
	default:
	}
}

// takeArchivedOff holds the repository of c off the board, if the record proves
// c and the board lists it, and says whether it did.
func (b *board) takeArchivedOff(c factArrived, at time.Time) bool {
	f := c.fact
	if !c.trusted || !slices.ContainsFunc(b.snap.Repos, func(r Repo) bool { return r.Forge == f.Forge && r.FullName == f.Repo }) {
		return false
	}
	b.deleted[repoKey{f.Forge, f.Repo}] = deletedRepo{seq: c.seq, at: at, archived: true}
	b.snap.GeneratedAt = at.UTC()

	return true
}

// endArchiveHold lets reads write the rows of an archived repository again. One
// that was deleted stays held.
func (b *board) endArchiveHold(key repoKey) {
	if b.deleted[key].archived {
		delete(b.deleted, key)
	}
}

// heldArchived says whether c archives a repository that is held off the board,
// which leaves nothing to read.
func (a *Aggregator) heldArchived(c RepoChange) bool {
	if !slices.ContainsFunc(c.Facts, func(f Fact) bool { return f.Kind == FactArchived }) {
		return false
	}
	a.mu.RLock()
	defer a.mu.RUnlock()

	return a.deleted[repoKey{c.Forge, c.Repo}].archived
}

// rereadHeldArchives forgets what the sources remember of each repository held
// off the board as archived. A read that fetched one while it was held left its
// rows out, so the next one must not keep them as unchanged.
func (a *Aggregator) rereadHeldArchives() {
	a.mu.RLock()
	var held []Fact
	for key, d := range a.deleted {
		if d.archived {
			held = append(held, Fact{Kind: FactArchived, Forge: key.forge, Repo: key.repo})
		}
	}
	a.mu.RUnlock()
	for _, f := range held {
		a.forget(f)
	}
}

// endFullRead closes a full read, whether or not it was folded.
func (a *Aggregator) endFullRead(seq uint64) {
	a.openReads.end(seq, "")
	a.rereadHeldArchives()
}

// compareArchive sets the archive against whether a read lists the repository.
func (p pendingFact) compareArchive(listed bool) []Comparison {
	read := "unlisted"
	if listed {
		read = "listed"
	}

	return []Comparison{{Fact: p.fact, Row: ItemRepository, Stated: "unlisted", Read: read, Differs: listed}}
}
