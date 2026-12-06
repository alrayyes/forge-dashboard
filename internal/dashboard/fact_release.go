package dashboard

import (
	"slices"
	"time"
)

// A release just published as a full one states which tag is the latest. Like a
// push, that is shown nowhere: it is remembered and compared with the next
// complete read that began after it. The read may legitimately say another tag
// when the release was an older line's, so a difference is a thing to look at,
// not yet a fault. A draft, a pre-release, an edit or a deletion states nothing
// a row holds, so nothing is remembered for them.

// GitHub sends both published and released for one publish, so a release that
// was compared may arrive again. The release compared last for each repository
// is kept for a day, and a delivery with its tag and time, or an older time, is
// dropped. The limit: a copy arriving after that day, or an older release when
// none was compared, is compared as new. A publish and a removal of one tag that
// couldn't be put in order are kept as compared too, so a copy of either
// arriving after the read that passed them isn't compared alone. Two publishes
// of different tags at one time keep one record, of the greater tag, so a late
// copy of the other is compared alone, as it always was.

// rememberComparedRelease keeps p, the newest per repository, and forgets what
// has expired.
func (b *board) rememberComparedRelease(p pendingFact, at time.Time) {
	f := p.fact
	kept := slices.DeleteFunc(slices.Clone(b.comparedReleases), func(o pendingFact) bool {
		return at.Sub(o.at) >= pendingLife || o.fact.Forge == f.Forge && o.fact.Repo == f.Repo
	})
	if len(kept) >= maxComparedFacts {
		kept = kept[len(kept)-maxComparedFacts+1:]
	}
	b.comparedReleases = slices.Concat(kept, []pendingFact{p})
}

// alreadyComparedRelease says whether f is the release compared last for its
// repository, or an older one. A release with a tag but a time that couldn't be
// read (At 0) is older than any with a real time, so it is dropped once one was
// compared, as it is when one is pending.
func (b *board) alreadyComparedRelease(f Fact, at time.Time) bool {
	return slices.ContainsFunc(b.comparedReleases, func(o pendingFact) bool {
		return at.Sub(o.at) < pendingLife && o.fact.Forge == f.Forge && o.fact.Repo == f.Repo &&
			(f.At < o.fact.At || f.At == o.fact.At && f.Tag == o.fact.Tag)
	})
}

// noteRelease remembers a release that states its tag, once per repository. A
// delivery out of order is told by its time: the later one wins, and the same
// time with another tag, which can't be put in order, is forgotten unseen.
func (b *board) noteRelease(c factArrived, at time.Time) {
	f := c.fact
	if f.Kind != FactRelease || f.Tag == "" {
		return
	}
	if b.alreadyComparedRelease(f, at) || b.alreadyComparedRemoval(f, at) {
		return
	}
	same := func(p pendingFact) bool {
		return p.fact.Kind == FactRelease && p.fact.Forge == f.Forge && p.fact.Repo == f.Repo
	}
	ambiguous := false
	if i := slices.IndexFunc(b.pending, same); i >= 0 {
		o := b.pending[i]
		switch {
		case f.At < o.fact.At, f.At == o.fact.At && f.Tag == o.fact.Tag:
			return
		case f.At == o.fact.At:
			ambiguous = true
			c.seq = max(c.seq, o.seq)
			c.fact.Tag = max(f.Tag, o.fact.Tag)
		}
	}
	drop, doubt := b.meetsRemoval(&c)
	if drop {
		return
	}
	ambiguous = ambiguous || doubt
	b.keepPending(c, at, same)
	b.pending[len(b.pending)-1].ambiguous = ambiguous
}

// compareRelease sets the release against the latest one a read has of the
// repository. A row with none says nothing to compare: the read may be one that
// makes no request for it.
func (p pendingFact) compareRelease(mains []MainBranch) []Comparison {
	f := p.fact
	if p.ambiguous {
		return nil
	}
	for _, m := range mains {
		if m.Forge == f.Forge && m.FullName == f.Repo && m.LatestRelease != nil {
			return []Comparison{{Fact: f, Row: ItemMainBranch, Stated: f.Tag, Read: m.LatestRelease.Tag, Differs: f.Tag != m.LatestRelease.Tag}}
		}
	}

	return nil
}
