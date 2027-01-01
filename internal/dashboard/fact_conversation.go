package dashboard

import (
	"slices"
	"strconv"
	"time"
)

// A review or a comment states something a later read can be set against: a
// submitted review its verdict, and a comment, or a comment on a diff, when it
// was written. Like a push, that is remembered and compared with the next
// complete read that began after it. Only a proven comment
// (fact_comment_shown.go), a proven request for changes
// (fact_verdict_shown.go) and a proven reopened thread (fact_thread_shown.go)
// are also shown. Edits and deletions
// state nothing a row holds, so nothing is remembered for them. A comment on an
// issue is remembered the same way (fact_issue_comment.go).
//
// A thread opened again states that its pull request has at least one open
// thread. A resolved one doesn't say how many are left, so it only takes back
// an unresolved one still waiting, which may be the same thread. No delivery
// says when, so a pair that arrives out of order counts as a difference.

// states reports whether f says something to compare. A review's verdict wins
// over its time, since a review is not counted among the comments a row dates.
func (f Fact) states() bool {
	switch f.Kind {
	case FactReview:
		return f.Verdict != "" || f.At != 0 || f.Thread == ThreadUnresolved
	case FactComment:
		return f.At != 0
	default:
		return false
	}
}

// byVerdict says f is compared by its verdict and not by its time.
func (f Fact) byVerdict() bool { return f.Kind == FactReview && f.Verdict != "" }

// noteConversation remembers a review or comment that states something, once
// per pull request and kind of statement: a verdict (approved and changes
// requested share one slot), a review's time, or a comment's time. The later
// time wins. Two different verdicts with the same time can't be told apart in
// order, so that entry is marked ambiguous, keeps the same verdict whichever
// came first, and is forgotten at the next read without being compared.
func (b *board) noteConversation(c factArrived, at time.Time) {
	f := c.fact
	if f.Thread == ThreadResolved {
		b.takeBackThread(f)
	}
	if !f.states() || b.alreadyComparedComment(f, at) {
		return
	}
	same := func(p pendingFact) bool {
		o := p.fact

		return o.Kind == f.Kind && o.Forge == f.Forge && o.Repo == f.Repo && o.Number == f.Number && o.byVerdict() == f.byVerdict() && o.Thread == f.Thread
	}
	ambiguous := false
	if i := slices.IndexFunc(b.pending, same); i >= 0 {
		o := b.pending[i]
		switch {
		case f.At < o.fact.At, f.At == o.fact.At && f.Verdict == o.fact.Verdict:
			return
		case f.At == o.fact.At:
			ambiguous = true
			c.seq = max(c.seq, o.seq)
			c.fact.Verdict = max(f.Verdict, o.fact.Verdict)
		}
	}
	b.keepPending(c, at, same)
	b.pending[len(b.pending)-1].ambiguous = ambiguous
}

// takeBackThread forgets the unresolved thread waiting on f's pull request.
func (b *board) takeBackThread(f Fact) {
	b.pending = slices.DeleteFunc(slices.Clone(b.pending), func(p pendingFact) bool {
		o := p.fact

		return o.Thread != "" && o.Forge == f.Forge && o.Repo == f.Repo && o.Number == f.Number
	})
}

// compareConversation sets a review or comment against the row of its pull
// request in a read. A read that doesn't report what the fact states, such as
// review state a forge can't give or the time of the newest comment, says
// nothing to compare.
func (p pendingFact) compareConversation(prs []PullRequest) []Comparison {
	f := p.fact
	if p.ambiguous {
		return nil
	}
	for _, pr := range prs {
		if pr.Forge != f.Forge || pr.Repo != f.Repo || pr.Number != f.Number {
			continue
		}
		var c Comparison
		var ok bool
		switch {
		case f.byVerdict():
			c, ok = p.compareVerdict(pr)
		case f.Thread != "":
			c, ok = p.compareThread(pr)
		default:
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

func (p pendingFact) compareThread(pr PullRequest) (Comparison, bool) {
	if pr.UnresolvedThreads == nil {
		return Comparison{}, false
	}

	return Comparison{
		Fact: p.fact, Row: ItemPullRequest, Number: pr.Number, Stated: string(p.fact.Thread), Read: strconv.Itoa(*pr.UnresolvedThreads),
		Differs: *pr.UnresolvedThreads < 1,
	}, true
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
