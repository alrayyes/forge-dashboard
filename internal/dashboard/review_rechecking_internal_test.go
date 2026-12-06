package dashboard

import (
	"testing"
	"time"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

func reviewArrived(forge Forge, verdict ReviewVerdict, trusted bool) factArrived {
	return factArrived{
		fact:    Fact{Kind: FactReview, Forge: forge, Repo: "o/a", Number: 1, Verdict: verdict},
		seq:     10,
		trusted: trusted,
	}
}

func verdictReads(forge Forge, agreed, differed int) map[comparisonKey]FactComparisonCount {
	return map[comparisonKey]FactComparisonCount{{forge, factReviewVerdict}: {Agreed: agreed, Differed: differed}}
}

func TestApply_ATrustedVerdictMarksItsPullRequestAndFetchesIt(t *testing.T) {
	t.Parallel()
	for _, verdict := range []ReviewVerdict{VerdictApproved, VerdictChangesRequested} {
		t.Run(string(verdict), func(t *testing.T) {
			t.Parallel()
			after, eff := apply(recheckBoard(), reviewArrived(ForgeGitHub, verdict, true), applyNow)

			assert.Equal(t, []int{1}, rechecking(after), "only the reviewed pull request, not #5")
			assert.Equal(t, []Item{{ItemPullRequest, "o/a", 1}}, eff.fetch)
			assert.True(t, eff.wrote)
			assert.Equal(t, CISuccess, after.snap.PullRequests[0].CI, "what the row says is not guessed from the review")
		})
	}
}

func TestApply_AnUntrustedVerdictMarksNothing(t *testing.T) {
	t.Parallel()
	after, eff := apply(recheckBoard(), reviewArrived(ForgeGitHub, VerdictApproved, false), applyNow)

	assert.Empty(t, rechecking(after))
	assert.False(t, eff.wrote)
}

func TestApply_AReviewWithoutAVerdictMarksNothingHoweverTrusted(t *testing.T) {
	t.Parallel()
	after, _ := apply(recheckBoard(), reviewArrived(ForgeGitHub, "", true), applyNow)

	assert.Empty(t, rechecking(after), "a dismissal, an edit or a comment-only review states no verdict")
}

func TestApply_ATrustedVerdictForAPullRequestNotOnTheBoardMarksNothing(t *testing.T) {
	t.Parallel()
	c := reviewArrived(ForgeGitHub, VerdictApproved, true)
	c.fact.Number = 99

	after, eff := apply(recheckBoard(), c, applyNow)

	assert.Empty(t, rechecking(after))
	assert.False(t, eff.wrote)
}

func TestApply_AVerdictMarkIsClearedByTheNextCompleteRead(t *testing.T) {
	t.Parallel()
	marked, _ := apply(recheckBoard(), reviewArrived(ForgeGitHub, VerdictApproved, true), applyNow)
	require.Equal(t, []int{1}, rechecking(marked))
	row := PullRequest{Forge: ForgeGitHub, Repo: "o/a", Number: 1, HeadSHA: "abc1234"}

	cleared, _ := apply(marked, recheckPoll(11, row), applyNow.Add(time.Second))

	assert.Empty(t, rechecking(cleared))
}

func TestComparisonLog_AVerdictIsTrustedOnTwentyAgreementsOfItsOwnForgeOnly(t *testing.T) {
	t.Parallel()
	log := comparisonLog{counts: verdictReads(ForgeGitHub, trustedAgreements, 0)}

	assert.True(t, log.verdictsProven(ForgeGitHub))
	assert.False(t, log.verdictsProven(ForgeForgejo), "another forge's record is its own")
	assert.False(t, (&comparisonLog{counts: verdictReads(ForgeGitHub, trustedAgreements-1, 0)}).verdictsProven(ForgeGitHub))
	assert.False(t, (&comparisonLog{counts: verdictReads(ForgeGitHub, trustedAgreements, 1)}).verdictsProven(ForgeGitHub), "one difference ends it")
}

func TestAggregator_AVerdictIsTrustedOnlyOnceTwentyVerdictReadsAgreedAndNoneDiffered(t *testing.T) {
	t.Parallel()
	for _, forge := range []Forge{ForgeGitHub, ForgeForgejo} {
		t.Run(string(forge), func(t *testing.T) {
			t.Parallel()
			agg := NewAggregator([]Source{})
			agg.board = recheckBoard()
			agg.snap.PullRequests[0].Forge = forge
			change := RepoChange{Forge: forge, Repo: "o/a", Facts: []Fact{reviewArrived(forge, VerdictApproved, false).fact}}

			agg.Delivered(change)
			assert.Empty(t, rechecking(agg.board), "no evidence yet: as before")

			agg.comparisons.counts = verdictReads(forge, trustedAgreements, 1)
			agg.Delivered(change)
			assert.Empty(t, rechecking(agg.board), "one difference ends the trust")

			agg.comparisons.counts = verdictReads(forge, trustedAgreements, 0)
			agg.Delivered(change)
			assert.Equal(t, []int{1}, rechecking(agg.board))
		})
	}
}

func TestAggregator_AReviewIsNotTrustedOnAnotherForgesRecord(t *testing.T) {
	t.Parallel()
	agg := NewAggregator([]Source{})
	agg.board = recheckBoard()
	agg.snap.PullRequests[0].Forge = ForgeForgejo
	agg.comparisons.counts = verdictReads(ForgeGitHub, trustedAgreements, 0)

	agg.Delivered(RepoChange{Forge: ForgeForgejo, Repo: "o/a", Facts: []Fact{reviewArrived(ForgeForgejo, VerdictApproved, false).fact}})

	assert.Empty(t, rechecking(agg.board))
}

func TestAggregator_OnlyVerdictComparisonsCountTowardsTrustingAVerdict(t *testing.T) {
	t.Parallel()
	agg := NewAggregator([]Source{})
	verdict := Fact{Kind: FactReview, Forge: ForgeGitHub, Repo: "o/a", Number: 1, Verdict: VerdictApproved}
	timed := Fact{Kind: FactReview, Forge: ForgeGitHub, Repo: "o/a", Number: 1, At: 100}
	comment := Fact{Kind: FactComment, Forge: ForgeGitHub, Repo: "o/a", Number: 1, At: 100}

	agg.recordComparisons([]Comparison{{Fact: verdict}, {Fact: timed}, {Fact: comment}, {Fact: verdict, Differs: true}})

	assert.Equal(t, FactComparisonCount{Agreed: 1, Differed: 1}, agg.comparisons.counts[comparisonKey{ForgeGitHub, factReviewVerdict}])
}

func TestAggregator_AVerdictAgreesWithALaterCompleteReadOfTheSameVersion(t *testing.T) {
	t.Parallel()
	pr := PullRequest{Forge: ForgeGitHub, Repo: "o/a", Number: 1, Review: &ReviewState{Decision: ReviewApproved, Approvals: 1}}
	p := pendingFact{fact: reviewArrived(ForgeGitHub, VerdictApproved, false).fact}
	agg := NewAggregator([]Source{})

	agg.recordComparisons(p.compareConversation([]PullRequest{pr}))

	assert.Equal(t, FactComparisonCount{Agreed: 1}, agg.comparisons.counts[comparisonKey{ForgeGitHub, factReviewVerdict}])
}

func TestPendingFact_AReviewIsComparedOnlyWithTheRowOfItsOwnForge(t *testing.T) {
	t.Parallel()
	forgejo := PullRequest{Forge: ForgeForgejo, Repo: "o/a", Number: 1, Review: &ReviewState{Decision: ReviewChangesRequested}}
	github := PullRequest{Forge: ForgeGitHub, Repo: "o/a", Number: 1, Review: &ReviewState{Decision: ReviewApproved, Approvals: 1}}
	p := pendingFact{fact: reviewArrived(ForgeGitHub, VerdictApproved, false).fact}

	compared := p.compareConversation([]PullRequest{forgejo, github})

	require.Len(t, compared, 1)
	assert.False(t, compared[0].Differs, "GitHub's own row agrees; Forgejo's row of the same number is not read")
	assert.Equal(t, string(ReviewApproved), compared[0].Read)
}
