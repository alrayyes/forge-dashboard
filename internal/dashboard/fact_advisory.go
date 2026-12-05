package dashboard

import (
	"slices"
	"time"
)

// A Dependabot alert states which alert changed and when. One just opened also
// states how serious it is, so the row, which holds the open count and the
// worst severity, should say at least that once a read has seen it. Like a
// push, that is shown nowhere: it is remembered and compared with the next
// complete read that began after it. A read may legitimately say less when the
// alert was closed in the meantime, so a difference is a thing to look at, not
// yet a fault. An alert that was closed states nothing a row holds, but it is
// remembered all the same, so an opening that arrives after it, and is older,
// is not compared.

// alertKey says two facts are about the same alert.
func alertKey(a, b Fact) bool {
	return a.Forge == b.Forge && a.Repo == b.Repo && a.Number == b.Number
}

// rememberComparedAlert keeps p, the newest per alert, and forgets what has
// expired.
func (b *board) rememberComparedAlert(p pendingFact, at time.Time) {
	kept := slices.DeleteFunc(slices.Clone(b.comparedAdvisories), func(o pendingFact) bool {
		return at.Sub(o.at) >= pendingLife || alertKey(o.fact, p.fact)
	})
	if len(kept) >= maxComparedFacts {
		kept = kept[len(kept)-maxComparedFacts+1:]
	}
	b.comparedAdvisories = slices.Concat(kept, []pendingFact{p})
}

// alreadyComparedAlert says whether f is the statement compared last for its
// alert, or an older one. A statement whose time couldn't be read (At 0) is
// older than any with a real time.
func (b *board) alreadyComparedAlert(f Fact, at time.Time) bool {
	return slices.ContainsFunc(b.comparedAdvisories, func(o pendingFact) bool {
		return at.Sub(o.at) < pendingLife && alertKey(o.fact, f) &&
			(f.At < o.fact.At || f.At == o.fact.At && f.Severity == o.fact.Severity)
	})
}

// noteAdvisory remembers what an alert states, once per alert. A delivery out
// of order is told by its time: the later one wins, and the same time with
// another severity, which can't be put in order, is forgotten unseen.
func (b *board) noteAdvisory(c factArrived, at time.Time) {
	f := c.fact
	if f.Kind != FactAdvisory || f.Number == 0 {
		return
	}
	if b.alreadyComparedAlert(f, at) {
		return
	}
	same := func(p pendingFact) bool { return p.fact.Kind == FactAdvisory && alertKey(p.fact, f) }
	ambiguous := false
	if i := slices.IndexFunc(b.pending, same); i >= 0 {
		o := b.pending[i]
		switch {
		case f.At < o.fact.At, f.At == o.fact.At && f.Severity == o.fact.Severity:
			return
		case f.At == o.fact.At:
			ambiguous = true
			c.seq = max(c.seq, o.seq)
		}
	}
	b.keepPending(c, at, same)
	b.pending[len(b.pending)-1].ambiguous = ambiguous
}

// compareAdvisory sets the alert against the advisories a read has of the
// repository: at least one open, and the worst no milder than the alert. A
// row with no answer says nothing to compare, nor does one that only counts
// the part of the dependencies it could see and found none.
func (p pendingFact) compareAdvisory(mains []MainBranch) []Comparison {
	f := p.fact
	if p.ambiguous || f.Severity == "" {
		return nil
	}
	for _, m := range mains {
		a := m.Advisories
		if m.Forge != f.Forge || m.FullName != f.Repo || a == nil || a.State != AdvisoriesKnown || a.Partial && a.Count == 0 {
			continue
		}
		differs := a.Count == 0 || a.Highest.Rank() < f.Severity.Rank()

		return []Comparison{{Fact: f, Row: ItemMainBranch, Stated: string(f.Severity), Read: string(a.Highest), Differs: differs}}
	}

	return nil
}
