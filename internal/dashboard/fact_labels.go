package dashboard

import (
	"slices"
	"strings"
	"time"
)

// A delivery that adds or removes a label of a pull request or an issue states
// the labels it carries now, the whole set, and when it was updated. That is
// what the row holds as its Labels, so the set is remembered and compared with
// the next complete read that began after it, shown nowhere. A pull request and
// an issue each have a kind of their own, so the two are counted apart and
// never set against one another's rows. A row the read no longer lists (closed)
// says nothing to compare. A set is the names alone, whatever order or colour
// either side lists them in, and an emptied set is a statement too.
//
// Deliveries state a time (the subject's update time), which tells the order of
// two edits of one set. Forges deliver at least once, so the set compared last
// for each subject is kept for a day, and a statement no newer than it is
// dropped instead of being counted twice.

// statesLabels says whether f states something a read can be set against.
func (f Fact) statesLabels() bool {
	return (f.Kind == FactPullRequestLabels || f.Kind == FactIssueLabels) && f.Number > 0
}

// labelSeparator divides the names of a set. Neither forge allows a line break
// in a label's name.
const labelSeparator = "\n"

// LabelSet is names written as a Fact holds them: each once, in order, so two
// sets of the same names are equal whatever order they were listed in. A fact
// is compared as a whole, which is why it holds a string and not a slice.
func LabelSet(names ...string) string {
	out := slices.Clone(names)
	slices.Sort(out)

	return strings.Join(slices.Compact(out), labelSeparator)
}

// sameLabels says whether a and b are the same set of labels, whether or not
// either was written in order.
func sameLabels(a, b string) bool {
	return LabelSet(strings.Split(a, labelSeparator)...) == LabelSet(strings.Split(b, labelSeparator)...)
}

// labelList is a set as a comparison shows it.
func labelList(set string) string {
	return strings.ReplaceAll(LabelSet(strings.Split(set, labelSeparator)...), labelSeparator, ", ")
}

// labelsKey says two facts are about the same labels: the same kind of subject,
// of the same forge, repository and number.
func labelsKey(a, b Fact) bool {
	return a.Kind == b.Kind && a.Forge == b.Forge && a.Repo == b.Repo && a.Number == b.Number
}

// comparedLabelsRoom is the list of compared label sets f belongs in: pull
// requests and issues each have one.
func (b *board) comparedLabelsRoom(f Fact) *[]pendingFact {
	if f.Kind == FactIssueLabels {
		return &b.comparedIssueLabels
	}

	return &b.comparedPullRequestLabels
}

// rememberComparedLabels keeps p, the newest per subject, and forgets what has
// expired.
func (b *board) rememberComparedLabels(p pendingFact, at time.Time) {
	room := b.comparedLabelsRoom(p.fact)
	kept := slices.DeleteFunc(slices.Clone(*room), func(o pendingFact) bool {
		return at.Sub(o.at) >= pendingLife || labelsKey(o.fact, p.fact)
	})
	if len(kept) >= maxComparedFacts {
		kept = kept[len(kept)-maxComparedFacts+1:]
	}
	*room = slices.Concat(kept, []pendingFact{p})
}

// alreadyComparedLabels says whether f is no newer than the statement compared
// last for its subject: a copy, an older one, or one at the same time that
// can't be put in order with it. The record also holds a pair that was dropped
// unseen as unorderable, so neither side can be compared later on its own. A
// statement whose time couldn't be read (At 0) is older than any with a real
// time.
func (b *board) alreadyComparedLabels(f Fact, at time.Time) bool {
	return slices.ContainsFunc(*b.comparedLabelsRoom(f), func(o pendingFact) bool {
		return at.Sub(o.at) < pendingLife && labelsKey(o.fact, f) && f.At <= o.fact.At
	})
}

// noteLabels remembers what labels a pull request or an issue is stated to
// carry, once per subject. A delivery out of order is told by its time: the
// later one wins, and the same time with other labels, which can't be put in
// order, is forgotten unseen.
func (b *board) noteLabels(c factArrived, at time.Time) {
	f := c.fact
	if !f.statesLabels() || b.alreadyComparedLabels(f, at) {
		return
	}
	same := func(p pendingFact) bool { return labelsKey(p.fact, f) }
	ambiguous := false
	if i := slices.IndexFunc(b.pending, same); i >= 0 {
		o := b.pending[i]
		switch {
		case f.At < o.fact.At, f.At == o.fact.At && sameLabels(f.Labels, o.fact.Labels):
			return
		case f.At == o.fact.At:
			ambiguous = true
			c.seq = max(c.seq, o.seq)
		}
	}
	b.keepPending(c, at, same)
	b.pending[len(b.pending)-1].ambiguous = ambiguous
}

// readLabels is the labels the read lists on the row f names, and whether it
// lists that row.
func (f Fact) readLabels(prs []PullRequest, issues []Issue) ([]Label, bool) {
	read, listed := []Label(nil), false
	if f.Kind == FactIssueLabels {
		for _, i := range issues {
			if i.Forge == f.Forge && i.Repo == f.Repo && i.Number == f.Number {
				read, listed = i.Labels, true
			}
		}

		return read, listed
	}
	for _, pr := range prs {
		if pr.Forge == f.Forge && pr.Repo == f.Repo && pr.Number == f.Number {
			read, listed = pr.Labels, true
		}
	}

	return read, listed
}

// compareLabels sets the stated labels against the row of the same kind and
// number a read has.
func (p pendingFact) compareLabels(prs []PullRequest, issues []Issue) []Comparison {
	f := p.fact
	if p.ambiguous {
		return nil
	}
	row := ItemPullRequest
	if f.Kind == FactIssueLabels {
		row = ItemIssueRow
	}
	read, listed := f.readLabels(prs, issues)
	if !listed {
		return nil
	}
	names := make([]string, 0, len(read))
	for _, l := range read {
		names = append(names, l.Name)
	}
	got := LabelSet(names...)

	return []Comparison{{
		Fact: f, Row: row, Number: f.Number, Stated: labelList(f.Labels), Read: labelList(got),
		Differs: !sameLabels(f.Labels, got),
	}}
}
