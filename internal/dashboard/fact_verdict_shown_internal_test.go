package dashboard

import (
	"testing"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

// reviewedBoard has pull request o/a#1 waiting for review.
func reviewedBoard() board {
	b := recheckBoard()
	b.snap.PullRequests[0].Review = &ReviewState{Decision: ReviewRequired, RequestedReviewers: 1}

	return b
}

// decision is the review decision of pull request o/a#1.
func decision(b board) ReviewDecision { return b.snap.PullRequests[0].Review.Decision }

// readAt is a complete poll of o/a#1, numbered seq, that says it waits for
// review.
func readAt(seq uint64) pollRead {
	return recheckPoll(seq, PullRequest{
		Forge: ForgeGitHub, Repo: "o/a", Number: 1, HeadSHA: "abc1234",
		Review: &ReviewState{Decision: ReviewRequired},
	})
}

func TestApply_AProvenRequestForChangesIsShownAndStillFetched(t *testing.T) {
	t.Parallel()
	before := reviewedBoard()

	b, eff := apply(before, reviewArrived(ForgeGitHub, VerdictChangesRequested, true), applyNow)

	assert.True(t, eff.wrote)
	assert.Equal(t, ReviewChangesRequested, decision(b))
	assert.Equal(t, ReviewRequired, decision(before), "the board it was applied to is left as it was")
	assert.Equal(t, []Item{{ItemPullRequest, "o/a", 1}}, eff.fetch, "what the delivery doesn't state is still fetched")
}

func TestApply_AnUnprovenRequestForChangesIsLeftToTheRefetch(t *testing.T) {
	t.Parallel()
	b, eff := apply(reviewedBoard(), reviewArrived(ForgeGitHub, VerdictChangesRequested, false), applyNow)

	assert.Equal(t, ReviewRequired, decision(b))
	assert.Equal(t, []Item{{ItemPullRequest, "o/a", 1}}, eff.fetch)
}

// An approval states that there is at least one approval, not what the pull
// request's decision now is, so the decision waits for the fetch.
func TestApply_AProvenApprovalLeavesTheDecisionToTheRefetch(t *testing.T) {
	t.Parallel()
	b, eff := apply(reviewedBoard(), reviewArrived(ForgeGitHub, VerdictApproved, true), applyNow)

	assert.Equal(t, ReviewRequired, decision(b))
	assert.Equal(t, []Item{{ItemPullRequest, "o/a", 1}}, eff.fetch)
}

func TestApply_ARequestForChangesGivesNoReviewStateToARowWithout(t *testing.T) {
	t.Parallel()
	b, _ := apply(recheckBoard(), reviewArrived(ForgeGitHub, VerdictChangesRequested, true), applyNow)

	assert.Nil(t, b.snap.PullRequests[0].Review, "the forge could not report review state")
}

func TestApply_AReadBegunBeforeAShownVerdictKeepsIt(t *testing.T) {
	t.Parallel()
	shown, _ := apply(reviewedBoard(), reviewArrived(ForgeGitHub, VerdictChangesRequested, true), applyNow)

	older, _ := apply(shown, readAt(9), applyNow)
	assert.Equal(t, ReviewChangesRequested, decision(older))

	newer, _ := apply(older, readAt(11), applyNow)
	assert.Equal(t, ReviewRequired, decision(newer), "a later read decides")
}

func TestApply_AShownVerdictIsNotKeptPastWhatTookItBack(t *testing.T) {
	t.Parallel()
	dismissal := reviewArrived(ForgeGitHub, "", true)
	dismissal.fact.Comment = CommentFact{Kind: CommentReview}
	for name, next := range map[string]factArrived{
		"an approval":        reviewArrived(ForgeGitHub, VerdictApproved, false),
		"a dismissed review": dismissal,
	} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()
			shown, _ := apply(reviewedBoard(), reviewArrived(ForgeGitHub, VerdictChangesRequested, true), applyNow)
			after, _ := apply(shown, next, applyNow)

			read, _ := apply(after, readAt(9), applyNow)

			assert.Equal(t, ReviewRequired, decision(read))
		})
	}
}

func TestApply_AVerdictOlderThanOneAlreadyShownIsNotShown(t *testing.T) {
	t.Parallel()
	later := reviewArrived(ForgeGitHub, VerdictChangesRequested, true)
	later.fact.At = thenUnix
	shown, _ := apply(reviewedBoard(), later, applyNow)
	read, _ := apply(shown, readAt(11), applyNow)
	require.Equal(t, ReviewRequired, decision(read))

	repeat := later
	repeat.seq = 12
	again, _ := apply(read, repeat, applyNow)

	assert.Equal(t, ReviewRequired, decision(again), "a delivery sent twice does not bring back what a read replaced")
}

func TestAggregator_ARequestForChangesIsShownOnlyOnItsForgesProvenRecord(t *testing.T) {
	t.Parallel()
	for name, tc := range map[string]struct {
		counts map[comparisonKey]FactComparisonCount
		want   ReviewDecision
	}{
		"proven":          {verdictReads(ForgeGitHub, trustedAgreements, 0), ReviewChangesRequested},
		"too few":         {verdictReads(ForgeGitHub, trustedAgreements-1, 0), ReviewRequired},
		"one difference":  {verdictReads(ForgeGitHub, trustedAgreements, 1), ReviewRequired},
		"another forge's": {verdictReads(ForgeForgejo, trustedAgreements, 0), ReviewRequired},
	} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()
			agg := NewAggregator([]Source{})
			agg.board = reviewedBoard()
			agg.comparisons.counts = tc.counts

			agg.Delivered(RepoChange{Forge: ForgeGitHub, Repo: "o/a", Facts: []Fact{
				reviewArrived(ForgeGitHub, VerdictChangesRequested, false).fact,
			}})

			assert.Equal(t, tc.want, decision(agg.board))
		})
	}
}
