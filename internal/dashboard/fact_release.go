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

// noteRelease remembers a release that states its tag, once per repository. A
// delivery out of order is told by its time: the later one wins, and the same
// time with another tag, which can't be put in order, is forgotten unseen.
func (b *board) noteRelease(c factArrived, at time.Time) {
	f := c.fact
	if f.Kind != FactRelease || f.Tag == "" {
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
