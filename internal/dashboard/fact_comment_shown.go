package dashboard

import (
	"slices"
	"time"
)

// A new comment states when it was written, which is what a pull request's or an
// issue's row holds as LastCommentAt. Once the record proves a forge's comment times
// reliable, the row takes that time from the delivery at once. The time only
// moves forward from a delivery. The newest comment delivered for each pull
// request is kept for a day, and one no newer than it changes nothing, so a
// repeat can't bring back a deleted comment's time. The delivery states no
// comment counts, so those wait for the fetch it still causes.

// showComment dates the pull request or issue of a proven comment, and says
// whether it did. A pull request and an issue never share a number in a
// repository, so the number says which row it is.
func (b *board) showComment(c factArrived, at time.Time) bool {
	f := c.fact
	if !c.trusted || f.Kind != FactComment || f.At == 0 {
		return false
	}
	i, j := b.commentRow(f)
	if i < 0 && j < 0 {
		return false
	}
	key := pullRequestKey(f.Forge, f.Repo, f.Number)
	shown, held := b.shownComments[key]
	if held && f.At <= shown.fact.At || !held && len(b.shownComments) >= maxPendingFacts {
		return false
	}
	b.shownComments[key] = pendingFact{fact: f, seq: c.seq, at: at}
	if j >= 0 {
		return b.showIssueComment(j, f)
	}
	if !f.newerComment(b.snap.PullRequests[i].LastCommentAt) {
		return false
	}
	b.snap.PullRequests = slices.Clone(b.snap.PullRequests)
	b.snap.PullRequests[i].LastCommentAt = f.commentTime()
	b.snap.PullRequests[i].LastCommentBy = f.Comment.Author

	return true
}

// showIssueComment dates issue j with f, when f is newer than what the row has.
func (b *board) showIssueComment(j int, f Fact) bool {
	if !f.newerComment(b.snap.Issues[j].LastCommentAt) {
		return false
	}
	b.snap.Issues = slices.Clone(b.snap.Issues)
	b.snap.Issues[j].LastCommentAt = f.commentTime()
	b.snap.Issues[j].LastCommentBy = f.Comment.Author

	return true
}

// commentRow finds the row f's comment belongs to: the index of a pull request
// or of an issue, the other being -1, or both -1 when the board has neither.
func (b *board) commentRow(f Fact) (pr, issue int) {
	pr = slices.IndexFunc(b.snap.PullRequests, func(row PullRequest) bool {
		return row.Forge == f.Forge && row.Repo == f.Repo && row.Number == f.Number
	})
	if pr >= 0 {
		return pr, -1
	}

	return -1, slices.IndexFunc(b.snap.Issues, func(row Issue) bool {
		return row.Forge == f.Forge && row.Repo == f.Repo && row.Number == f.Number
	})
}

func (f Fact) newerComment(than *time.Time) bool { return than == nil || than.Unix() < f.At }

func (f Fact) commentTime() *time.Time {
	at := time.Unix(f.At, 0).UTC()

	return &at
}

// keepShownComments puts the shown comment times back, in place, on the rows of
// a read numbered seq that began before their delivery. A later read decides.
func (b *board) keepShownComments(prs []PullRequest, issues []Issue, seq uint64, at time.Time) {
	if len(b.shownComments) == 0 {
		return
	}
	for i := range prs {
		pr := &prs[i]
		p, ok := b.shownComments[pullRequestKey(pr.Forge, pr.Repo, pr.Number)]
		if ok && seq <= p.seq && at.Sub(p.at) < pendingLife && p.fact.newerComment(pr.LastCommentAt) {
			pr.LastCommentAt = p.fact.commentTime()
			pr.LastCommentBy = p.fact.Comment.Author
		}
	}
	for i := range issues {
		is := &issues[i]
		p, ok := b.shownComments[pullRequestKey(is.Forge, is.Repo, is.Number)]
		if ok && seq <= p.seq && at.Sub(p.at) < pendingLife && p.fact.newerComment(is.LastCommentAt) {
			is.LastCommentAt = p.fact.commentTime()
			is.LastCommentBy = p.fact.Comment.Author
		}
	}
}
