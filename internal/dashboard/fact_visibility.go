package dashboard

import (
	"slices"
	"time"
)

// A GitHub repository delivery that makes a repository public or private states
// who can see it. It is remembered and compared with the next complete read
// that began after it. Only a full read lists repositories, so a scoped read
// never answers for it. A read that doesn't say (an empty Visibility) says
// nothing to compare.
//
// Once the record proves these facts reliable, a privatization also changes the
// repository's row at once. A publicization never does: it can be old or
// redelivered, so only a read says a repository is public.

// statedAs is a visibility shown from a delivery, and the number of the newest read
// begun by then. No read that old may change it back.
type statedAs struct {
	visibility Visibility
	seq        uint64
}

// showVisibility writes v, private or internal, on a public repository's row and
// says whether that changed it. A row already in that class stays as it is: no
// comparison tells the two apart, and internal is the wider audience.
func (b *board) showVisibility(key repoKey, v Visibility) bool {
	i := slices.IndexFunc(b.snap.Repos, func(r Repo) bool { return r.Forge == key.forge && r.FullName == key.repo })
	if i < 0 {
		return false
	}
	if was := b.snap.Repos[i].Visibility; was == v || seenAs(was) == VisibilityPrivate {
		return false
	}
	b.snap.Repos = slices.Clone(b.snap.Repos)
	b.snap.Repos[i].Visibility = v

	return true
}

// keepStatedVisibilities puts back what deliveries stated over the rows of a
// full or late read numbered seq that began before them, and forgets what a
// read of its forge begun afterwards has now answered.
func (b *board) keepStatedVisibilities(seq uint64, readForges map[Forge]bool) {
	for key, stated := range b.statedVisibility {
		switch {
		case seq <= stated.seq:
			b.showVisibility(key, stated.visibility)
		case readForges[key.forge]:
			delete(b.statedVisibility, key)
		}
	}
}

// visibilityKey says two facts are about the same repository.
func visibilityKey(a, b Fact) bool {
	return a.Forge == b.Forge && a.Repo == b.Repo
}

// statesVisibility says whether f states something a read can be set against.
func (f Fact) statesVisibility() bool {
	return f.Kind == FactVisibility && f.Visibility != ""
}

// rememberComparedVisibility keeps p, the newest per repository, and forgets
// what has expired.
func (b *board) rememberComparedVisibility(p pendingFact, at time.Time) {
	kept := slices.DeleteFunc(slices.Clone(b.comparedVisibilities), func(o pendingFact) bool {
		return at.Sub(o.at) >= pendingLife || visibilityKey(o.fact, p.fact)
	})
	if len(kept) >= maxComparedFacts {
		kept = kept[len(kept)-maxComparedFacts+1:]
	}
	b.comparedVisibilities = slices.Concat(kept, []pendingFact{p})
}

// alreadyComparedVisibility says whether f is no newer than the statement
// compared last for its repository: a copy, an older one, or one at the same
// time that can't be put in order with it. The record also holds a pair that
// was dropped unseen as unorderable, so neither side can be compared later on
// its own. A statement whose time couldn't be read (At 0) is older than any
// with a real time.
func (b *board) alreadyComparedVisibility(f Fact, at time.Time) bool {
	return slices.ContainsFunc(b.comparedVisibilities, func(o pendingFact) bool {
		return at.Sub(o.at) < pendingLife && visibilityKey(o.fact, f) &&
			f.At <= o.fact.At
	})
}

// noteVisibility remembers what a repository is stated to be, once per
// repository, shows it where showStated allows, and says whether the row
// changed. A delivery out of order is told by its time: the later one wins, and
// the same time with another answer, which can't be put in order, is not
// compared and is taken as not public.
func (b *board) noteVisibility(c factArrived, at time.Time) bool {
	f := c.fact
	if !f.statesVisibility() {
		return false
	}
	if b.alreadyComparedVisibility(f, at) {
		return b.pairsWithCompared(f, at) && b.showStated(c, VisibilityPrivate)
	}
	same := func(p pendingFact) bool { return p.fact.Kind == FactVisibility && visibilityKey(p.fact, f) }
	ambiguous := false
	if i := slices.IndexFunc(b.pending, same); i >= 0 {
		o := b.pending[i]
		switch {
		case f.At < o.fact.At, f.At == o.fact.At && f.Visibility == o.fact.Visibility:
			return false
		case f.At == o.fact.At:
			ambiguous = true
			c.seq = max(c.seq, o.seq)
		}
	}
	b.keepPending(c, at, same)
	b.pending[len(b.pending)-1].ambiguous = ambiguous

	if ambiguous {
		return b.showStated(c, VisibilityPrivate)
	}

	return b.showStated(c, f.Visibility)
}

// pairsWithCompared says whether f is the other answer at the time of the
// statement compared last for its repository.
func (b *board) pairsWithCompared(f Fact, at time.Time) bool {
	return slices.ContainsFunc(b.comparedVisibilities, func(o pendingFact) bool {
		return at.Sub(o.at) < pendingLife && visibilityKey(o.fact, f) &&
			f.At == o.fact.At && seenAs(f.Visibility) != seenAs(o.fact.Visibility)
	})
}

// showStated puts v on the row and holds it against older reads, if the record
// proves c's kind reliable, and says whether the row changed. Public is never
// put there, and ends what was held.
func (b *board) showStated(c factArrived, v Visibility) bool {
	key := repoKey{c.fact.Forge, c.fact.Repo}
	if v == VisibilityPublic {
		delete(b.statedVisibility, key)

		return false
	}
	if !c.trusted {
		return false
	}
	b.statedVisibility[key] = statedAs{v, c.seq}

	return b.showVisibility(key, v)
}

// compareVisibility sets the stated visibility against the row a read has of
// the repository, when that row says one.
func (p pendingFact) compareVisibility(repos []Repo) []Comparison {
	f := p.fact
	if p.ambiguous {
		return nil
	}
	for _, r := range repos {
		if r.Forge == f.Forge && r.FullName == f.Repo && r.Visibility != "" {
			return []Comparison{{Fact: f, Row: ItemRepository, Stated: string(f.Visibility), Read: string(r.Visibility), Differs: seenAs(f.Visibility) != seenAs(r.Visibility)}}
		}
	}

	return nil
}

// seenAs is who can see a repository, as far as a delivery can tell. A
// privatization that doesn't say more states private, and the forge's own
// listing may call that repository internal, so the two are one class.
func seenAs(v Visibility) Visibility {
	if v == VisibilityInternal {
		return VisibilityPrivate
	}

	return v
}
