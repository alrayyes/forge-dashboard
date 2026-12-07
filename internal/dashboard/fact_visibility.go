package dashboard

import (
	"slices"
	"time"
)

// A GitHub repository delivery that makes a repository public or private states
// who can see it. That is what a Repo holds as Visibility, so the row changes at
// once, and the statement is also remembered and compared with the next complete
// read that began after it. Only a full read lists repositories, so a scoped
// read never answers for it. A read that doesn't say (an empty Visibility) says
// nothing to compare.
//
// It is shown without a record of agreements first: the delivery's action is
// the change itself, and repositories change visibility too rarely to ever
// build one.

// statedAs is a visibility a delivery stated, and the number of the newest read
// begun by then. No read that old may change it back.
type statedAs struct {
	visibility Visibility
	seq        uint64
}

// showVisibility writes v on the repository's row and says whether that changed
// it. A privatization that says no more states private, so an internal row
// stays internal.
func (b *board) showVisibility(key repoKey, v Visibility) bool {
	i := slices.IndexFunc(b.snap.Repos, func(r Repo) bool { return r.Forge == key.forge && r.FullName == key.repo })
	if i < 0 {
		return false
	}
	if was := b.snap.Repos[i].Visibility; was == v || was == VisibilityInternal && v == VisibilityPrivate {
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

// noteVisibility shows and remembers what a repository is stated to be, once
// per repository, and says whether the row changed. A delivery out of order is
// told by its time: the later one wins, and the same time with another answer,
// which can't be put in order, is neither compared nor held against a read.
func (b *board) noteVisibility(c factArrived, at time.Time) bool {
	f := c.fact
	if !f.statesVisibility() || b.alreadyComparedVisibility(f, at) {
		return false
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

	key := repoKey{f.Forge, f.Repo}
	if ambiguous {
		delete(b.statedVisibility, key)

		return false
	}
	b.statedVisibility[key] = statedAs{f.Visibility, c.seq}

	return b.showVisibility(key, f.Visibility)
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
