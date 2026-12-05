package dashboard

import (
	"slices"
	"time"
)

// A review or a comment states something a later read can be set against: a
// submitted review its verdict, and a comment, or a comment on a diff, when it
// was written. Like a push, that is remembered and compared with the next
// complete read that began after it, and shown nowhere. Edits, deletions,
// threads and comments on issues state nothing a row holds, so nothing is
// remembered for them.

// states reports whether f says something to compare. A review's verdict wins
// over its time, since a review is not counted among the comments a row dates.
func (f Fact) states() bool {
	switch f.Kind {
	case FactReview:
		return f.Verdict != "" || f.At != 0
	case FactComment:
		return f.At != 0
	default:
		return false
	}
}

// byVerdict says f is compared by its verdict and not by its time.
func (f Fact) byVerdict() bool { return f.Kind == FactReview && f.Verdict != "" }

// newerThan orders two facts that state about the same thing, so that arrival
// order never matters: the later time, then the greater verdict.
func (f Fact) newerThan(o Fact) bool {
	if f.At != o.At {
		return f.At > o.At
	}

	return f.Verdict > o.Verdict
}

// noteConversation remembers a review or comment that states something, once
// per pull request and kind of statement, keeping the newest.
func (b *board) noteConversation(c factArrived, at time.Time) {
	f := c.fact
	if !f.states() {
		return
	}
	same := func(p pendingFact) bool {
		o := p.fact

		return o.Kind == f.Kind && o.Forge == f.Forge && o.Repo == f.Repo && o.Number == f.Number && o.byVerdict() == f.byVerdict()
	}
	if i := slices.IndexFunc(b.pending, same); i >= 0 && !f.newerThan(b.pending[i].fact) {
		return
	}
	b.keepPending(c, at, same)
}

// compareConversation sets a review or comment against the row of its pull
// request in a read. A read that doesn't report what the fact states, such as
// review state a forge can't give or the time of the newest comment, says
// nothing to compare.
func (p pendingFact) compareConversation(prs []PullRequest) []Comparison {
	f := p.fact
	for _, pr := range prs {
		if pr.Forge != f.Forge || pr.Repo != f.Repo || pr.Number != f.Number {
			continue
		}
		var c Comparison
		var ok bool
		if f.byVerdict() {
			c, ok = p.compareVerdict(pr)
		} else {
			c, ok = p.compareTime(pr)
		}
		if ok {
			return []Comparison{c}
		}
	}

	return nil
}

func (p pendingFact) compareVerdict(pr PullRequest) (Comparison, bool) {
	if pr.Review == nil {
		return Comparison{}, false
	}
	c := Comparison{Fact: p.fact, Row: ItemPullRequest, Number: pr.Number, Stated: string(p.fact.Verdict), Read: string(pr.Review.Decision)}
	switch p.fact.Verdict {
	case VerdictApproved:
		c.Differs = pr.Review.Approvals < 1
	case VerdictChangesRequested:
		c.Differs = pr.Review.Decision != ReviewChangesRequested
	default:
		return Comparison{}, false
	}

	return c, true
}

func (p pendingFact) compareTime(pr PullRequest) (Comparison, bool) {
	if pr.LastCommentAt == nil {
		return Comparison{}, false
	}
	stated := time.Unix(p.fact.At, 0).UTC().Format(time.RFC3339)

	return Comparison{
		Fact: p.fact, Row: ItemPullRequest, Number: pr.Number, Stated: stated, Read: pr.LastCommentAt.UTC().Format(time.RFC3339),
		Differs: pr.LastCommentAt.Unix() < p.fact.At,
	}, true
}
