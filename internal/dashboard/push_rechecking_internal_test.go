package dashboard

import (
	"testing"
	"time"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

func pushBoard() board {
	b := applyBoard()
	b.snap.PullRequests = []PullRequest{
		{Forge: ForgeGitHub, Repo: "o/a", Number: 1, BaseBranch: "main", HeadBranch: "feature", HeadSHA: "abc1234", CI: CISuccess},
		{Forge: ForgeGitHub, Repo: "o/a", Number: 2, BaseBranch: "feature", HeadBranch: "other", HeadSHA: "def5678"},
		{Forge: ForgeGitHub, Repo: "o/a", Number: 3, BaseBranch: "main", HeadBranch: "feature", HeadSHA: "fff0000", CrossRepository: true},
	}

	return b
}

func pushArrived(branch string, trusted bool) factArrived {
	return factArrived{fact: push(branch, "abc1234def", ""), seq: 10, trusted: trusted}
}

func headReads(agreed, differed int) map[comparisonKey]FactComparisonCount {
	return map[comparisonKey]FactComparisonCount{{ForgeGitHub, factPushHead}: {Agreed: agreed, Differed: differed}}
}

func TestApply_ATrustedPushMarksThePullRequestsItIsTheHeadOf(t *testing.T) {
	t.Parallel()
	after, eff := apply(pushBoard(), pushArrived("feature", true), applyNow)

	assert.Equal(t, []int{1}, rechecking(after), "a fork's branch of the same name and a pull request on it as base are not marked")
	assert.True(t, eff.wrote)
	assert.Equal(t, CISuccess, after.snap.PullRequests[0].CI, "what the row says is not guessed from the push")
}

func TestApply_AnUntrustedPushMarksNothing(t *testing.T) {
	t.Parallel()
	after, eff := apply(pushBoard(), pushArrived("feature", false), applyNow)

	assert.Empty(t, rechecking(after))
	assert.False(t, eff.wrote)
}

func TestApply_ATrustedPushToABaseBranchMarksNothing(t *testing.T) {
	t.Parallel()
	after, _ := apply(pushBoard(), pushArrived("main", true), applyNow)

	assert.Empty(t, rechecking(after), "nothing marks on a base push yet")
}

func TestApply_APushMarkIsClearedByTheNextCompleteRead(t *testing.T) {
	t.Parallel()
	marked, _ := apply(pushBoard(), pushArrived("feature", true), applyNow)
	require.Equal(t, []int{1}, rechecking(marked))
	row := PullRequest{Forge: ForgeGitHub, Repo: "o/a", Number: 1, HeadSHA: "abc1234"}

	cleared, _ := apply(marked, recheckPoll(11, row), applyNow.Add(time.Second))

	assert.Empty(t, rechecking(cleared))
}

func TestComparisonLog_APushIsTrustedOnTwentyHeadAgreementsOfItsOwnForgeOnly(t *testing.T) {
	t.Parallel()
	log := comparisonLog{counts: headReads(trustedAgreements, 0)}

	assert.True(t, log.trusted(ForgeGitHub))
	assert.False(t, log.trusted(ForgeForgejo), "another forge's record is its own")
	assert.False(t, (&comparisonLog{counts: headReads(trustedAgreements-1, 0)}).trusted(ForgeGitHub))
	assert.False(t, (&comparisonLog{counts: headReads(trustedAgreements, 1)}).trusted(ForgeGitHub), "one difference ends it")
}

func TestAggregator_ThePushIsTrustedOnlyOnceTwentyHeadReadsAgreedAndNoneDiffered(t *testing.T) {
	t.Parallel()
	agg := NewAggregator([]Source{})
	agg.board = pushBoard()
	change := RepoChange{Forge: ForgeGitHub, Repo: "o/a", Facts: []Fact{pushArrived("feature", true).fact}}

	agg.Delivered(change)
	assert.Empty(t, rechecking(agg.board), "no evidence yet: as before")

	agg.comparisons.counts = headReads(trustedAgreements, 1)
	agg.Delivered(change)
	assert.Empty(t, rechecking(agg.board), "one difference ends the trust")

	agg.comparisons.counts = headReads(trustedAgreements, 0)
	agg.Delivered(change)
	assert.Equal(t, []int{1}, rechecking(agg.board))
}

func TestAggregator_AForgejoPullRequestIsNotMarkedOnGitHubsRecord(t *testing.T) {
	t.Parallel()
	agg := NewAggregator([]Source{})
	agg.board = pushBoard()
	agg.snap.PullRequests = append(agg.snap.PullRequests,
		PullRequest{Forge: ForgeForgejo, Repo: "o/a", Number: 9, BaseBranch: "main", HeadBranch: "feature", HeadSHA: "abc1234"})
	agg.comparisons.counts = headReads(trustedAgreements, 0)

	agg.Delivered(RepoChange{Forge: ForgeGitHub, Repo: "o/a", Facts: []Fact{pushArrived("feature", true).fact}})

	assert.Equal(t, []int{1}, rechecking(agg.board), "GitHub's own pull request is marked, Forgejo's #9 is not")
}

func TestApply_AGitHubPushNeverTouchesAForgejoPullRequestOfTheSameBranch(t *testing.T) {
	t.Parallel()
	b := pushBoard()
	b.snap.PullRequests = []PullRequest{{Forge: ForgeForgejo, Repo: "o/a", Number: 9, HeadBranch: "feature", HeadSHA: "abc1234"}}

	after, eff := apply(b, pushArrived("feature", true), applyNow)

	assert.Empty(t, rechecking(after))
	assert.False(t, eff.wrote, "nothing was marked, so nothing is announced")
}

func TestAggregator_AForgejoPushIsNotTrustedOnGitHubsRecord(t *testing.T) {
	t.Parallel()
	agg := NewAggregator([]Source{})
	agg.board = pushBoard()
	agg.snap.PullRequests = []PullRequest{{Forge: ForgeForgejo, Repo: "o/a", Number: 9, HeadBranch: "feature", HeadSHA: "abc1234"}}
	agg.comparisons.counts = headReads(trustedAgreements, 0)
	other := Fact{Kind: FactPush, Forge: ForgeForgejo, Repo: "o/a", Branch: "feature", Commit: "abc1234def"}

	agg.Delivered(RepoChange{Forge: ForgeForgejo, Repo: "o/a", Facts: []Fact{other}})

	assert.Empty(t, rechecking(agg.board))
}

func TestAggregator_MainBranchPushesDoNotCountTowardsMarkingAPullRequest(t *testing.T) {
	t.Parallel()
	agg := NewAggregator([]Source{})
	f := push("main", "abc1234def", "")
	var compared []Comparison
	for range trustedAgreements {
		compared = append(compared, Comparison{Fact: f, Row: ItemMainBranch, Stated: f.Commit, Read: f.Commit})
	}

	agg.recordComparisons(compared)

	assert.Equal(t, trustedAgreements, agg.FactComparisons(f.Forge, FactPush).Agreed)
	assert.False(t, agg.comparisons.trusted(f.Forge))
}

func TestAggregator_APullRequestHeadComparisonCountsTowardsMarking(t *testing.T) {
	t.Parallel()
	agg := NewAggregator([]Source{})
	f := push("feature", "abc1234def", "")

	agg.recordComparisons([]Comparison{{Fact: f, Row: ItemPullRequest, Number: 1, Stated: f.Commit, Read: "zzz", Differs: true}})

	assert.Equal(t, 1, agg.comparisons.counts[comparisonKey{f.Forge, factPushHead}].Differed)
}

func TestAggregator_APushWithNoCommitMarksNothingEvenOnATrustedRecord(t *testing.T) {
	t.Parallel()
	agg := NewAggregator([]Source{})
	agg.board = pushBoard()
	agg.comparisons.counts = headReads(trustedAgreements, 0)

	agg.Delivered(RepoChange{Forge: ForgeGitHub, Repo: "o/a", Facts: []Fact{push("feature", "", "")}})

	assert.Empty(t, rechecking(agg.board), "a push with no tip is never compared, so it is not trusted")
}

func TestAggregator_AMainBranchDifferenceDoesNotEndTheBarForMarkingAPullRequest(t *testing.T) {
	t.Parallel()
	agg := NewAggregator([]Source{})
	f := push("main", "abc1234def", "")
	agg.comparisons.counts = headReads(trustedAgreements, 0)

	agg.recordComparisons([]Comparison{{Fact: f, Row: ItemMainBranch, Stated: f.Commit, Read: "zzz", Differs: true}})

	assert.Equal(t, FactComparisonCount{Agreed: trustedAgreements}, agg.comparisons.counts[comparisonKey{f.Forge, factPushHead}])
	assert.True(t, agg.comparisons.trusted(f.Forge), "a main-branch difference says nothing of a head")
}

func TestAggregator_OnePushCountsOnceHoweverManyPullRequestsHaveItsBranchAsHead(t *testing.T) {
	t.Parallel()
	agg := NewAggregator([]Source{})
	f := push("feature", "abc1234def", "")
	var compared []Comparison
	for n := range trustedAgreements {
		compared = append(compared, Comparison{Fact: f, Row: ItemPullRequest, Number: n + 1, Stated: f.Commit, Read: f.Commit})
	}

	agg.recordComparisons(compared)

	assert.Equal(t, FactComparisonCount{Agreed: 1}, agg.comparisons.counts[comparisonKey{f.Forge, factPushHead}])
	assert.False(t, agg.comparisons.trusted(f.Forge), "one push is one piece of evidence")
}

func TestAggregator_OnePushThatDiffersOnAnyHeadCountsOneDifference(t *testing.T) {
	t.Parallel()
	agg := NewAggregator([]Source{})
	f := push("feature", "abc1234def", "")

	agg.recordComparisons([]Comparison{
		{Fact: f, Row: ItemPullRequest, Number: 1, Stated: f.Commit, Read: f.Commit},
		{Fact: f, Row: ItemPullRequest, Number: 2, Stated: f.Commit, Read: "zzz", Differs: true},
		{Fact: f, Row: ItemPullRequest, Number: 3, Stated: f.Commit, Read: "yyy", Differs: true},
	})

	assert.Equal(t, FactComparisonCount{Differed: 1}, agg.comparisons.counts[comparisonKey{f.Forge, factPushHead}])
}
