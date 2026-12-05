package dashboard

import (
	"slices"
	"time"
)

// A push that was compared is forgotten, so a copy of it, or of an older push
// to the same branch, that arrives afterwards would be compared again, with a
// read that has moved on. That would count one delivery twice, or a stale tip
// as a difference. The pushes compared last are kept to tell those apart.

// maxComparedFacts bounds what is kept of compared pushes, and apart from it of
// compared releases.
const maxComparedFacts = 1000

// rememberCompared keeps p, the newest per branch, and forgets what has
// expired.
func (b *board) rememberCompared(p pendingFact, at time.Time) {
	f := p.fact
	kept := slices.DeleteFunc(slices.Clone(b.compared), func(o pendingFact) bool {
		return at.Sub(o.at) >= pendingLife || o.fact.Forge == f.Forge && o.fact.Repo == f.Repo && o.fact.Branch == f.Branch
	})
	if len(kept) >= maxComparedFacts {
		kept = kept[len(kept)-maxComparedFacts+1:]
	}
	b.compared = slices.Concat(kept, []pendingFact{p})
}

// alreadyCompared says whether f is a push that was compared, or one the
// compared push of its branch followed.
func (b *board) alreadyCompared(f Fact, at time.Time) bool {
	return slices.ContainsFunc(b.compared, func(o pendingFact) bool {
		return at.Sub(o.at) < pendingLife && o.fact.Forge == f.Forge && o.fact.Repo == f.Repo && o.fact.Branch == f.Branch &&
			(o.fact == f || o.fact.followed(f))
	})
}

// followed says whether f is a push the push o came after, that arrived late.
// That o's previous commit is f's commit is not enough: a revert, a force-push
// back to an older commit and a branch made again at its earlier commit all
// have it, and are newer. They differ in what they follow. A late older push
// follows what o's own parent was, never o's commit, and it names one. Only
// the push just before o is told this way, so one two or more back is taken
// as new.
func (o Fact) followed(f Fact) bool {
	return sameCommit(o.Previous, f.Commit) && f.Previous != "" && !sameCommit(f.Previous, o.Commit)
}
