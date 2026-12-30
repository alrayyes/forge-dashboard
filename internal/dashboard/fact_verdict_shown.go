package dashboard

import (
	"slices"
	"time"
)

// A submitted review that asks for changes states the pull request's decision.
// Once the record proves a forge's verdicts reliable, the row takes it from the
// delivery at once. It is kept for a day, so a read begun before it can't take
// it back, until an approval or a dismissal does. An approval is not shown: it
// states that there is an approval, not what the decision now is.

// showVerdict gives the row of a proven request for changes that decision, and
// says whether it did. The pull request is still fetched, for the counts.
func (b *board) showVerdict(c factArrived, at time.Time) bool {
	f := c.fact
	if f.Kind != FactReview {
		return false
	}
	key := pullRequestKey(f.Forge, f.Repo, f.Number)
	if f.takesBackVerdict() {
		delete(b.shownVerdicts, key)

		return false
	}
	if !c.trusted || f.Verdict != VerdictChangesRequested {
		return false
	}
	i := slices.IndexFunc(b.snap.PullRequests, func(row PullRequest) bool {
		return row.Forge == f.Forge && row.Repo == f.Repo && row.Number == f.Number
	})
	if i < 0 || b.snap.PullRequests[i].Review == nil {
		return false
	}
	// A forge that states no time for a review is taken in the order it arrives.
	shown, held := b.shownVerdicts[key]
	if held && f.At != 0 && f.At <= shown.fact.At || !held && len(b.shownVerdicts) >= maxPendingFacts {
		return false
	}
	b.shownVerdicts[key] = pendingFact{fact: f, seq: c.seq, at: at}
	if b.snap.PullRequests[i].Review.Decision == ReviewChangesRequested {
		return false
	}
	b.snap.PullRequests = slices.Clone(b.snap.PullRequests)
	b.snap.PullRequests[i].Review = b.snap.PullRequests[i].Review.askingForChanges()

	return true
}

// takesBackVerdict says f, a review, ends a request for changes shown before
// it: an approval, or a review that wrote nothing and states nothing, which is
// a dismissal.
func (f Fact) takesBackVerdict() bool {
	return f.Verdict == VerdictApproved || f.Verdict == "" && f.Thread == "" && f.Comment.Named() && f.Comment.Write == ""
}

// askingForChanges is a copy of r that asks for changes.
func (r *ReviewState) askingForChanges() *ReviewState {
	next := *r
	next.Decision = ReviewChangesRequested

	return &next
}

// keepShownVerdicts puts the shown decisions back, in place, on the rows of a
// read numbered seq that began before their delivery. A later read decides.
func (b *board) keepShownVerdicts(prs []PullRequest, seq uint64, at time.Time) {
	if len(b.shownVerdicts) == 0 {
		return
	}
	for i := range prs {
		pr := &prs[i]
		p, ok := b.shownVerdicts[pullRequestKey(pr.Forge, pr.Repo, pr.Number)]
		if ok && seq <= p.seq && at.Sub(p.at) < pendingLife && pr.Review != nil {
			pr.Review = pr.Review.askingForChanges()
		}
	}
}
