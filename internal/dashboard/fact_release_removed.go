package dashboard

import (
	"slices"
	"time"
)

// A release deleted after it was published as a full one is a statement about
// the latest release too: its tag can no longer be the one a read names. Like a
// publish, that is shown nowhere: it is remembered and compared with the next
// complete read that began after it. The read may legitimately name the tag
// again when another release was made with it in the meantime, so a difference
// is a thing to look at, not yet a fault. A draft or a pre-release was never
// the latest, so deleting one states nothing, and the adapter says none.
//
// The removal is stated with the time its release was published, since a
// deletion carries no time of its own. That orders it against a publish of the
// same tag: the later release is the one the tag now names.

// removalKey says two facts are about the same tag of the same repository.
func removalKey(a, b Fact) bool {
	return a.Forge == b.Forge && a.Repo == b.Repo && a.Tag == b.Tag
}

// rememberComparedRemoval keeps p, the newest per tag, and forgets what has
// expired.
func (b *board) rememberComparedRemoval(p pendingFact, at time.Time) {
	kept := slices.DeleteFunc(slices.Clone(b.comparedRemovals), func(o pendingFact) bool {
		return at.Sub(o.at) >= pendingLife || removalKey(o.fact, p.fact)
	})
	if len(kept) >= maxComparedFacts {
		kept = kept[len(kept)-maxComparedFacts+1:]
	}
	b.comparedRemovals = slices.Concat(kept, []pendingFact{p})
}

// alreadyComparedRemoval says whether a removal compared lately was of a release
// as new as f's, or newer. For a removal that is a copy or an older one; for a
// publish, only one of a later release says anything about what a read names.
func (b *board) alreadyComparedRemoval(f Fact, at time.Time) bool {
	return slices.ContainsFunc(b.comparedRemovals, func(o pendingFact) bool {
		return at.Sub(o.at) < pendingLife && removalKey(o.fact, f) && f.At <= o.fact.At
	})
}

// publishedSince says whether a publish compared lately was of a release newer
// than the one the removal f is of.
func (b *board) publishedSince(f Fact, at time.Time) bool {
	return slices.ContainsFunc(b.comparedReleases, func(o pendingFact) bool {
		return at.Sub(o.at) < pendingLife && removalKey(o.fact, f) && f.At < o.fact.At
	})
}

// pendingPublish is the index of the publish waiting for a read that names f's
// tag, or -1.
func (b *board) pendingPublish(f Fact) int {
	return slices.IndexFunc(b.pending, func(p pendingFact) bool {
		return p.fact.Kind == FactRelease && removalKey(p.fact, f)
	})
}

// pendingRemoval is the index of the removal waiting for a read that names f's
// tag, or -1.
func (b *board) pendingRemoval(f Fact) int {
	return slices.IndexFunc(b.pending, func(p pendingFact) bool {
		return p.fact.Kind == FactReleaseRemoved && removalKey(p.fact, f)
	})
}

// forgetPending drops the pending fact at i. The slice is replaced, never
// edited.
func (b *board) forgetPending(i int) {
	b.pending = slices.Delete(slices.Clone(b.pending), i, i+1)
}

// doubtPending marks the pending fact at i as one whose newest state can't be
// told, and makes it wait for a read that began after seq as well.
func (b *board) doubtPending(i int, seq uint64) {
	b.pending = slices.Clone(b.pending)
	b.pending[i].ambiguous = true
	b.pending[i].seq = max(b.pending[i].seq, seq)
}

// meetsRemoval settles the publish c against a removal of the same tag still
// waiting for a read. A publish of a later release than the removed one leaves
// the removal saying nothing of it, so the removal is forgotten. At the same
// time it is the removed release itself, published before it was deleted, so
// the publish is dropped and the removal stands. A publish of an older release
// can't be put in order against the removal, so neither is compared: it says
// so, and takes the later of the two sequence numbers, as the removal does.
func (b *board) meetsRemoval(c *factArrived) (drop, ambiguous bool) {
	i := b.pendingRemoval(c.fact)
	if i < 0 {
		return false, false
	}
	o := b.pending[i]
	switch {
	case c.fact.At > o.fact.At:
		b.forgetPending(i)

		return false, false
	case c.fact.At == o.fact.At:
		return true, false
	}
	b.doubtPending(i, c.seq)
	c.seq = max(c.seq, o.seq)

	return false, true
}

// wasLatest says whether the board shows f's tag as the latest release of its
// repository. A release that wasn't the latest, or whose repository has no
// latest on the board, can't have been the one a read names, so its deletion
// would agree with any read and proves nothing.
func (b *board) wasLatest(f Fact) bool {
	return slices.ContainsFunc(b.snap.MainBranches, func(m MainBranch) bool {
		return m.Forge == f.Forge && m.FullName == f.Repo && m.LatestRelease != nil && m.LatestRelease.Tag == f.Tag
	})
}

// latestElsewhere says whether the board shows another tag than f's as the
// latest release of its repository. A row with no latest, or no row at all,
// contradicts nothing.
func (b *board) latestElsewhere(f Fact) bool {
	return slices.ContainsFunc(b.snap.MainBranches, func(m MainBranch) bool {
		return m.Forge == f.Forge && m.FullName == f.Repo && m.LatestRelease != nil && m.LatestRelease.Tag != f.Tag
	})
}

// noteReleaseRemoved remembers the removal of a release that states its tag
// and when it was published, once per tag. A copy of it, or a removal of an
// older release, is dropped. A removal counts only if the board shows its
// release as the latest, since the deletion of any other agrees with every
// read. A publish of the same tag still waiting for a read only says GitHub
// published it, not that it was the latest, so it doesn't stand in for that: at
// the same time they are one release, and the removal stands, with the publish
// dropped, only if the board's row doesn't show another latest (one with none,
// or no row, contradicts nothing). Otherwise the removal is dropped and the
// publish is left to be compared as it would be. A removal of a newer release
// than the publish can't be put in order with it, so the pair waits for a read
// that began after both.
func (b *board) noteReleaseRemoved(c factArrived, at time.Time) {
	f := c.fact
	if f.Kind != FactReleaseRemoved || f.Tag == "" || f.At == 0 {
		return
	}
	if b.alreadyComparedRemoval(f, at) || b.publishedSince(f, at) {
		return
	}
	same := func(p pendingFact) bool { return p.fact.Kind == FactReleaseRemoved && removalKey(p.fact, f) }
	if i := slices.IndexFunc(b.pending, same); i >= 0 && f.At <= b.pending[i].fact.At {
		return
	}
	ambiguous := false
	if i := b.pendingPublish(f); i >= 0 {
		o := b.pending[i]
		switch {
		case o.fact.At > f.At:
			return
		case o.fact.At == f.At:
			if b.latestElsewhere(f) {
				return
			}
			b.forgetPending(i)
		default:
			b.doubtPending(i, c.seq)
			c.seq = max(c.seq, o.seq)
			ambiguous = true
		}
	} else if !b.wasLatest(f) {
		return
	}
	b.keepPending(c, at, same)
	b.pending[len(b.pending)-1].ambiguous = ambiguous
}

// compareRemoval sets the removal against the latest release a read has of the
// repository. A row with none says nothing to compare: the read may be one that
// makes no request for it.
func (p pendingFact) compareRemoval(mains []MainBranch) []Comparison {
	f := p.fact
	if p.ambiguous {
		return nil
	}
	for _, m := range mains {
		if m.Forge == f.Forge && m.FullName == f.Repo && m.LatestRelease != nil {
			return []Comparison{{Fact: f, Row: ItemMainBranch, Stated: f.Tag, Read: m.LatestRelease.Tag, Differs: m.LatestRelease.Tag == f.Tag}}
		}
	}

	return nil
}
