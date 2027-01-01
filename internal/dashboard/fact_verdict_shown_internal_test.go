package dashboard

import (
	"testing"

	"github.com/stretchr/testify/assert"
)

// reviewedBoard has pull request o/a#1 waiting for review.
func reviewedBoard() board {
	b := recheckBoard()
	b.snap.PullRequests[0].Review = &ReviewState{Decision: ReviewRequired, RequestedReviewers: 1}

	return b
}

// decision is the review decision of pull request o/a#1.
func decision(b board) ReviewDecision { return b.snap.PullRequests[0].Review.Decision }

// asked is ann's delivered request for changes at the given time, which the
// record of requests proves or not.
func asked(at int64, proven bool) factArrived {
	c := reviewArrived(ForgeGitHub, VerdictChangesRequested, proven)
	c.requestTrusted = proven
	c.fact.At = at
	c.fact.Comment = CommentFact{Author: "ann", Kind: CommentReview, Write: WriteCreated}

	return c
}

// approved is a delivered approval by author at the given time.
func approved(author string, at int64) factArrived {
	c := reviewArrived(ForgeGitHub, VerdictApproved, false)
	c.fact.At = at
	c.fact.Comment = CommentFact{Author: author, Kind: CommentReview, Write: WriteCreated}

	return c
}

// dismissed is a delivered dismissal of the review author submitted at the
// given time.
func dismissed(author string, at int64) factArrived {
	c := reviewArrived(ForgeGitHub, "", false)
	c.fact.Comment = CommentFact{Author: author, At: at, Kind: CommentReview}

	return c
}

// delivered applies each of facts in turn.
func delivered(b board, facts ...factArrived) board {
	for _, c := range facts {
		b, _ = apply(b, c, applyNow)
	}

	return b
}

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

	b, eff := apply(before, asked(thenUnix, true), applyNow)

	assert.True(t, eff.wrote)
	assert.Equal(t, ReviewChangesRequested, decision(b))
	assert.Equal(t, ReviewRequired, decision(before), "the board it was applied to is left as it was")
	assert.Equal(t, []Item{{ItemPullRequest, "o/a", 1}}, eff.fetch, "what the delivery doesn't state is still fetched")
}

func TestApply_AnUnprovenRequestForChangesIsLeftToTheRefetch(t *testing.T) {
	t.Parallel()
	b, eff := apply(reviewedBoard(), asked(thenUnix, false), applyNow)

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
	b, _ := apply(recheckBoard(), asked(thenUnix, true), applyNow)

	assert.Nil(t, b.snap.PullRequests[0].Review, "the forge could not report review state")
}

func TestApply_AReadBegunBeforeAShownVerdictKeepsIt(t *testing.T) {
	t.Parallel()
	shown, _ := apply(reviewedBoard(), asked(thenUnix, true), applyNow)

	older, _ := apply(shown, readAt(9), applyNow)
	assert.Equal(t, ReviewChangesRequested, decision(older))

	newer, _ := apply(older, readAt(11), applyNow)
	assert.Equal(t, ReviewRequired, decision(newer), "a later read decides")
}

// An older poll of another pull request writes this one's row again.
func TestApply_ANewerPollsAnswerOutlivesAShownRequest(t *testing.T) {
	t.Parallel()
	shown, _ := apply(withSecond(reviewedBoard()), asked(thenUnix, true), applyNow)

	newer, _ := apply(shown, readAt(11), applyNow)
	older, _ := apply(newer, secondRead(9), applyNow)

	assert.Equal(t, ReviewRequired, decision(older))
}

func TestApply_AShownRequestIsNotKeptPastWhatItsAuthorTookBack(t *testing.T) {
	t.Parallel()
	for name, next := range map[string]factArrived{
		"an approval":        approved("ann", thenUnix+1),
		"a dismissed review": dismissed("ann", thenUnix),
	} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()
			b := delivered(reviewedBoard(), asked(thenUnix, true), next, approved("bob", thenUnix+2))

			read, _ := apply(b, readAt(9), applyNow)

			assert.Equal(t, ReviewRequired, decision(read))
		})
	}
}

func TestApply_AShownRequestIsKeptPastWhatDoesNotTakeItBack(t *testing.T) {
	t.Parallel()
	for name, next := range map[string]factArrived{
		"an older approval arriving late": approved("ann", thenUnix-60),
		"another reviewer's approval":     approved("bob", thenUnix+60),
		"another reviewer's dismissal":    dismissed("bob", thenUnix-60),
		"its author's older dismissal":    dismissed("ann", thenUnix-60),
	} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()
			b := delivered(reviewedBoard(), asked(thenUnix, true), next)

			read, _ := apply(b, readAt(9), applyNow)

			assert.Equal(t, ReviewChangesRequested, decision(read))
		})
	}
}

func TestApply_ARequestNoNewerThanTheLastVerdictIsNotShown(t *testing.T) {
	t.Parallel()
	request := asked(thenUnix, true)
	redelivered := request
	redelivered.seq = 12
	for name, facts := range map[string][]factArrived{
		"late, after an approval":         {approved("ann", thenUnix+60), request},
		"redelivered, after an approval":  {request, approved("ann", thenUnix+60), redelivered},
		"redelivered, after a dismissal":  {request, dismissed("ann", thenUnix), redelivered},
		"late, after its own dismissal":   {dismissed("ann", thenUnix), request},
		"redelivered, after a later read": {request, redelivered},
	} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()
			// A read begun since has replaced whatever was shown.
			b := delivered(reviewedBoard(), facts[:len(facts)-1]...)
			b, _ = apply(b, readAt(11), applyNow)

			b = delivered(b, facts[len(facts)-1])

			assert.Equal(t, ReviewRequired, decision(b))
		})
	}
}

func TestAggregator_TwentyApprovalsShowNoRequestForChanges(t *testing.T) {
	t.Parallel()
	agg := NewAggregator([]Source{})
	agg.board = reviewedBoard()
	approval := Comparison{Fact: approved("ann", thenUnix).fact, Row: ItemPullRequest}
	for range trustedAgreements {
		agg.recordComparisons([]Comparison{approval})
	}

	agg.Delivered(RepoChange{Forge: ForgeGitHub, Repo: "o/a", Facts: []Fact{asked(thenUnix, false).fact}})

	assert.Equal(t, ReviewRequired, decision(agg.board))
	assert.Equal(t, []int{1}, rechecking(agg.board), "the mark rests on all verdicts")
}

func TestAggregator_ARequestForChangesIsShownOnlyOnItsForgesProvenRecord(t *testing.T) {
	t.Parallel()
	for name, tc := range map[string]struct {
		counts map[comparisonKey]FactComparisonCount
		want   ReviewDecision
	}{
		"proven":          {requestReads(ForgeGitHub, trustedAgreements, 0), ReviewChangesRequested},
		"too few":         {requestReads(ForgeGitHub, trustedAgreements-1, 0), ReviewRequired},
		"one difference":  {requestReads(ForgeGitHub, trustedAgreements, 1), ReviewRequired},
		"another forge's": {requestReads(ForgeForgejo, trustedAgreements, 0), ReviewRequired},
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

func requestReads(forge Forge, agreed, differed int) map[comparisonKey]FactComparisonCount {
	return map[comparisonKey]FactComparisonCount{{forge, factRequestedChanges}: {Agreed: agreed, Differed: differed}}
}

func TestAggregator_RequestsForChangesAreCountedApartAndAmongTheVerdicts(t *testing.T) {
	t.Parallel()
	agg := NewAggregator([]Source{})

	agg.recordComparisons([]Comparison{
		{Fact: asked(thenUnix, false).fact, Row: ItemPullRequest},
		{Fact: approved("ann", thenUnix).fact, Row: ItemPullRequest},
	})

	assert.Equal(t, FactComparisonCount{Agreed: 1}, agg.FactComparisons(ForgeGitHub, factRequestedChanges))
	assert.Equal(t, FactComparisonCount{Agreed: 2}, agg.FactComparisons(ForgeGitHub, factReviewVerdict))
	for _, n := range agg.comparisons.report().Comparisons {
		assert.NotEqual(t, factRequestedChanges, n.Kind, "a subset only trust uses")
	}
}
