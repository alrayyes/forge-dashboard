package dashboard

import (
	"slices"
	"time"
)

// A submitted review that asks for changes says the pull request has changes
// requested. Once the record proves a forge's requests reliable, the row takes
// that decision from the delivery at once, though a later read may decide
// otherwise. It is kept against a read begun before it until its author
// approves or their review is dismissed. An approval is not shown: it states
// that there is an approval, not what the decision now is.
//
// The newest verdict of each pull request is remembered for a day, proven or
// not, so that a request delivered late or twice is not shown over it. A forge
// that states no time for a review (Forgejo) is taken in the order it arrives.
// One held request is remembered per pull request, the latest shown: its
// author taking it back ends the hold even if another reviewer asked too. Where
// a delivery names no author, any approval or dismissal ends it.

// latestVerdict is what the deliveries of one pull request's reviews said last.
type latestVerdict struct {
	// submitted is the Unix time of the newest review with a verdict, 0 when no
	// delivery stated one.
	submitted int64
	// shown says a request for changes, submitted at since by author, is kept
	// against reads begun by seq.
	shown  bool
	author string
	since  int64
	seq    uint64
	// at is when the latest of these deliveries arrived.
	at time.Time
}

// showVerdict notes what a review says of its pull request's verdict, gives the
// row of a proven request for changes that decision, and says whether it did.
// The pull request is still fetched, for the counts.
func (b *board) showVerdict(c factArrived, at time.Time) bool {
	f := c.fact
	dismissal := f.dismisses()
	if f.Kind != FactReview || f.Verdict == "" && !dismissal {
		return false
	}
	key := pullRequestKey(f.Forge, f.Repo, f.Number)
	latest, held := b.verdicts[key]
	if !held && len(b.verdicts) >= maxPendingFacts {
		return false
	}
	stated := f.At
	if dismissal {
		// The time of the review taken back, so it can't come again.
		stated = f.Comment.At
	}
	newRequest := f.Verdict == VerdictChangesRequested && (!held || stated == 0 || stated > latest.submitted)
	latest.submitted, latest.at = max(latest.submitted, stated), at
	if latest.takenBack(f, stated) {
		latest.shown = false
	}
	wrote := false
	if newRequest && c.requestTrusted {
		if i := b.reviewRow(f); i >= 0 {
			latest.shown, latest.author, latest.since, latest.seq = true, f.Comment.Author, stated, c.seq
			wrote = b.askForChanges(i)
		}
	}
	b.verdicts[key] = latest

	return wrote
}

// takenBack says whether f, stating the time stated, is the held request's
// author approving or being dismissed after it.
func (l latestVerdict) takenBack(f Fact, stated int64) bool {
	if f.Verdict != VerdictApproved && !f.dismisses() {
		return false
	}
	if l.author != "" && f.Comment.Author != "" && l.author != f.Comment.Author {
		return false
	}

	return stated == 0 || stated >= l.since
}

// reviewRow is the index of the pull request f reviews, -1 when the board has
// none or its forge could not report review state.
func (b *board) reviewRow(f Fact) int {
	return slices.IndexFunc(b.snap.PullRequests, func(row PullRequest) bool {
		return row.Forge == f.Forge && row.Repo == f.Repo && row.Number == f.Number && row.Review != nil
	})
}

// askForChanges gives pull request i that decision, and says whether it had
// another.
func (b *board) askForChanges(i int) bool {
	if b.snap.PullRequests[i].Review.Decision == ReviewChangesRequested {
		return false
	}
	b.snap.PullRequests = slices.Clone(b.snap.PullRequests)
	b.snap.PullRequests[i].Review = b.snap.PullRequests[i].Review.askingForChanges()

	return true
}

// dismisses says f is a review taken back: one that wrote nothing and states
// nothing.
func (f Fact) dismisses() bool {
	return f.Kind == FactReview && f.Verdict == "" && f.Thread == "" && f.Comment.Named() && f.Comment.Write == ""
}

// askingForChanges is a copy of r that asks for changes.
func (r *ReviewState) askingForChanges() *ReviewState {
	next := *r
	next.Decision = ReviewChangesRequested

	return &next
}

// keepShownVerdicts puts the shown decisions back, in place, on the rows of a
// read numbered seq that began before their delivery. A later read decides, and
// a row a later poll answered for keeps what that poll said.
func (b *board) keepShownVerdicts(prs []PullRequest, seq uint64, at time.Time) {
	if len(b.verdicts) == 0 {
		return
	}
	for i := range prs {
		pr := &prs[i]
		key := pullRequestKey(pr.Forge, pr.Repo, pr.Number)
		p := b.verdicts[key]
		if p.shown && seq <= p.seq && at.Sub(p.at) < pendingLife && pr.Review != nil && !b.polledSince(key, p.seq) {
			pr.Review = pr.Review.askingForChanges()
		}
	}
}
