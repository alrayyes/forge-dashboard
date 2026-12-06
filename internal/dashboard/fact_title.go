package dashboard

import (
	"slices"
	"time"
)

// An edit that changes the title of a pull request or an issue states what it
// is now titled. That is what the row holds as its Title, so it is remembered
// and compared with the next complete read that began after it, shown nowhere.
// A pull request and an issue each have a kind of their own, so the two are
// counted apart and never set against one another's rows. A row the read no
// longer lists (closed) and one it gives no title for say nothing to compare.
//
// Deliveries state a time (the subject's update time), which tells the order of
// two edits of one title. Forges deliver at least once, so the title compared
// last for each subject is kept for a day, and a statement no newer than it is
// dropped instead of being counted twice.

// statesTitle says whether f states something a read can be set against.
func (f Fact) statesTitle() bool {
	return (f.Kind == FactPullRequestTitle || f.Kind == FactIssueTitle) && f.Number > 0 && f.Title != ""
}

// titleKey says two facts are about the same title: the same kind of subject,
// of the same forge, repository and number.
func titleKey(a, b Fact) bool {
	return a.Kind == b.Kind && a.Forge == b.Forge && a.Repo == b.Repo && a.Number == b.Number
}

// comparedTitleRoom is the list of compared titles f belongs in: pull requests
// and issues each have one.
func (b *board) comparedTitleRoom(f Fact) *[]pendingFact {
	if f.Kind == FactIssueTitle {
		return &b.comparedIssueTitles
	}

	return &b.comparedPullRequestTitles
}

// rememberComparedTitle keeps p, the newest per subject, and forgets what has
// expired.
func (b *board) rememberComparedTitle(p pendingFact, at time.Time) {
	room := b.comparedTitleRoom(p.fact)
	kept := slices.DeleteFunc(slices.Clone(*room), func(o pendingFact) bool {
		return at.Sub(o.at) >= pendingLife || titleKey(o.fact, p.fact)
	})
	if len(kept) >= maxComparedFacts {
		kept = kept[len(kept)-maxComparedFacts+1:]
	}
	*room = slices.Concat(kept, []pendingFact{p})
}

// alreadyComparedTitle says whether f is no newer than the statement compared
// last for its subject: a copy, an older one, or one at the same time that
// can't be put in order with it. The record also holds a pair that was dropped
// unseen as unorderable, so neither side can be compared later on its own. A
// statement whose time couldn't be read (At 0) is older than any with a real
// time.
func (b *board) alreadyComparedTitle(f Fact, at time.Time) bool {
	return slices.ContainsFunc(*b.comparedTitleRoom(f), func(o pendingFact) bool {
		return at.Sub(o.at) < pendingLife && titleKey(o.fact, f) && f.At <= o.fact.At
	})
}

// noteTitle remembers what a pull request or an issue is stated to be titled,
// once per subject. A delivery out of order is told by its time: the later one
// wins, and the same time with another title, which can't be put in order, is
// forgotten unseen.
func (b *board) noteTitle(c factArrived, at time.Time) {
	f := c.fact
	if !f.statesTitle() || b.alreadyComparedTitle(f, at) {
		return
	}
	same := func(p pendingFact) bool { return titleKey(p.fact, f) }
	ambiguous := false
	if i := slices.IndexFunc(b.pending, same); i >= 0 {
		o := b.pending[i]
		switch {
		case f.At < o.fact.At, f.At == o.fact.At && f.Title == o.fact.Title:
			return
		case f.At == o.fact.At:
			ambiguous = true
			c.seq = max(c.seq, o.seq)
		}
	}
	b.keepPending(c, at, same)
	b.pending[len(b.pending)-1].ambiguous = ambiguous
}

// compareTitle sets the stated title against the row of the same kind and
// number a read has, when that row says one.
func (p pendingFact) compareTitle(prs []PullRequest, issues []Issue) []Comparison {
	f := p.fact
	if p.ambiguous {
		return nil
	}
	row := ItemPullRequest
	if f.Kind == FactIssueTitle {
		row = ItemIssueRow
	}
	read := readTitle(f, prs, issues)
	if read == "" {
		return nil
	}

	return []Comparison{{Fact: f, Row: row, Number: f.Number, Stated: f.Title, Read: read, Differs: f.Title != read}}
}

// readTitle is the title a read gives the pull request or issue f states one
// of, empty when it lists none or gives it none.
func readTitle(f Fact, prs []PullRequest, issues []Issue) string {
	if f.Kind == FactIssueTitle {
		for _, i := range issues {
			if i.Forge == f.Forge && i.Repo == f.Repo && i.Number == f.Number {
				return i.Title
			}
		}

		return ""
	}
	for _, pr := range prs {
		if pr.Forge == f.Forge && pr.Repo == f.Repo && pr.Number == f.Number {
			return pr.Title
		}
	}

	return ""
}
