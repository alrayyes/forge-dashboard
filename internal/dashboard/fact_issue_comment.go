package dashboard

import (
	"slices"
	"time"
)

// A comment on an issue states when it was written, and a forge bumps the
// issue's update time when one is added, so a later complete read of the
// repository should list the issue as updated no earlier than that. The comment
// is remembered as a pull request's comment is (fact_conversation.go) and
// compared with that read, counted apart from the pull request ones. That count,
// with the pull request one, decides whether a delivery dates an issue's row
// (fact_comment_shown.go). A pull request and an issue never share a number in a repository, so
// the number says which row a comment belongs to; a closed issue is not listed
// and has nothing to compare.
//
// Forges deliver at least once, so a comment that was compared may arrive again.
// The newest comment compared for each issue is kept for a day, and a comment no
// newer than it is dropped. That would otherwise count one comment twice.

// factIssueComment counts the comments compared with an issue, which is the only
// comparison that says anything of an issue's update time. A comment on a pull
// request is counted under FactComment.
const factIssueComment FactKind = "issueComment"

// sameIssue says whether f and o are comments on the same issue (or pull
// request: the number is all there is to tell).
func (f Fact) sameIssue(o Fact) bool {
	return o.Forge == f.Forge && o.Repo == f.Repo && o.Number == f.Number
}

// compareIssueComment sets a comment against the issue of its number in a read.
// A number a pull request has is not an issue, and an issue whose read has no
// update time says nothing to compare.
func (p pendingFact) compareIssueComment(prs []PullRequest, issues []Issue) []Comparison {
	f := p.fact
	if slices.ContainsFunc(prs, func(pr PullRequest) bool { return pr.Forge == f.Forge && pr.Repo == f.Repo && pr.Number == f.Number }) {
		return nil
	}
	for _, i := range issues {
		if i.Forge != f.Forge || i.Repo != f.Repo || i.Number != f.Number || i.UpdatedAt.IsZero() {
			continue
		}

		return []Comparison{{
			Fact: f, Row: ItemIssueRow, Number: f.Number,
			Stated:  time.Unix(f.At, 0).UTC().Format(time.RFC3339),
			Read:    i.UpdatedAt.UTC().Format(time.RFC3339),
			Differs: i.UpdatedAt.Unix() < f.At,
		}}
	}

	return nil
}

// commentedIssue says whether p is a comment that a read set against an issue.
func (p pendingFact) commentedIssue(results []Comparison) bool {
	return p.fact.Kind == FactComment && slices.ContainsFunc(results, func(c Comparison) bool { return c.Row == ItemIssueRow })
}

// rememberComparedComment keeps p, the newest per issue, and forgets what has
// expired.
func (b *board) rememberComparedComment(p pendingFact, at time.Time) {
	kept := slices.DeleteFunc(slices.Clone(b.comparedComments), func(o pendingFact) bool {
		return at.Sub(o.at) >= pendingLife || p.fact.sameIssue(o.fact)
	})
	if len(kept) >= maxComparedFacts {
		kept = kept[len(kept)-maxComparedFacts+1:]
	}
	b.comparedComments = slices.Concat(kept, []pendingFact{p})
}

// alreadyComparedComment says whether f is no newer than the comment compared
// last for its issue.
func (b *board) alreadyComparedComment(f Fact, at time.Time) bool {
	return f.Kind == FactComment && slices.ContainsFunc(b.comparedComments, func(o pendingFact) bool {
		return at.Sub(o.at) < pendingLife && f.sameIssue(o.fact) && f.At <= o.fact.At
	})
}
