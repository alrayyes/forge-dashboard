package dashboard

import (
	"slices"
	"time"
)

// A delivery that archives a repository states that the forge's listing will no
// longer have it, since archived repositories are not tracked. That is shown
// nowhere: it is remembered and compared with the next complete read of the
// forge that began after it. An unarchive says nothing to compare, because a
// repository can be unlisted for other reasons; it only ends the archive.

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

// compareArchive sets the archive against whether a read lists the repository.
func (p pendingFact) compareArchive(listed bool) []Comparison {
	read := "unlisted"
	if listed {
		read = "listed"
	}

	return []Comparison{{Fact: p.fact, Row: ItemRepository, Stated: "unlisted", Read: read, Differs: listed}}
}
