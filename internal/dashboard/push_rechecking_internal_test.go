package dashboard

import (
	"testing"

	"github.com/stretchr/testify/assert"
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

	assert.Empty(t, rechecking(after), "nothing compares a base push yet")
}

func TestAggregator_ThePushIsTrustedOnlyOnceTwentyReadsAgreedAndNoneDiffered(t *testing.T) {
	t.Parallel()
	agg := NewAggregator([]Source{})
	agg.board = pushBoard()
	change := RepoChange{Forge: ForgeGitHub, Repo: "o/a", Facts: []Fact{pushArrived("feature", true).fact}}

	agg.Delivered(change)
	assert.Empty(t, rechecking(agg.board), "no evidence yet: as before")

	agg.comparisons.counts = map[comparisonKey]FactComparisonCount{{ForgeGitHub, FactPush}: {Agreed: trustedAgreements, Differed: 1}}
	agg.Delivered(change)
	assert.Empty(t, rechecking(agg.board), "one difference ends the trust")

	agg.comparisons.counts = map[comparisonKey]FactComparisonCount{{ForgeGitHub, FactPush}: {Agreed: trustedAgreements}}
	agg.Delivered(change)
	assert.Equal(t, []int{1}, rechecking(agg.board))

	agg.board = pushBoard()
	other := Fact{Kind: FactPush, Forge: ForgeForgejo, Repo: "o/a", Branch: "feature", Commit: "abc1234def"}
	agg.Delivered(RepoChange{Forge: ForgeForgejo, Repo: "o/a", Facts: []Fact{other}})
	assert.Empty(t, rechecking(agg.board), "another forge's record is its own")
}
