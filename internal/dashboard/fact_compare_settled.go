package dashboard

import (
	"slices"
	"time"
)

// A push that was compared is forgotten, so a copy of it, or of an older push
// to the same branch, that arrives afterwards would be compared again, with a
// read that has moved on. That would count one delivery twice, or a stale tip
// as a difference. The pushes compared last are kept to tell those apart.

// maxComparedPushes bounds what is kept of compared pushes.
const maxComparedPushes = 1000

// rememberCompared keeps p, the newest per branch.
func (b *board) rememberCompared(p pendingFact) {
	f := p.fact
	kept := slices.DeleteFunc(slices.Clone(b.compared), func(o pendingFact) bool {
		return o.fact.Forge == f.Forge && o.fact.Repo == f.Repo && o.fact.Branch == f.Branch
	})
	if len(kept) >= maxComparedPushes {
		kept = kept[len(kept)-maxComparedPushes+1:]
	}
	b.compared = slices.Concat(kept, []pendingFact{p})
}

// alreadyCompared says whether f is a push that was compared, or one the
// compared push of its branch followed.
func (b *board) alreadyCompared(f Fact, at time.Time) bool {
	return slices.ContainsFunc(b.compared, func(o pendingFact) bool {
		return at.Sub(o.at) < pendingLife && o.fact.Forge == f.Forge && o.fact.Repo == f.Repo && o.fact.Branch == f.Branch &&
			(o.fact == f || sameCommit(o.fact.Previous, f.Commit))
	})
}
