package dashboard

import (
	"testing"

	"github.com/stretchr/testify/assert"
)

func baseReads(agreed, differed int) map[comparisonKey]FactComparisonCount {
	return map[comparisonKey]FactComparisonCount{{ForgeGitHub, factPushBase}: {Agreed: agreed, Differed: differed}}
}

func baseComparisons(f Fact, differing ...int) []Comparison {
	var out []Comparison
	for n := range trustedAgreements {
		out = append(out, Comparison{Fact: f, Row: ItemPullRequest, Number: n + 1, Base: true, Stated: f.Commit, Read: f.Commit})
	}
	for _, n := range differing {
		out[n].Read, out[n].Differs = "zzz", true
	}

	return out
}

func TestApply_APushProvenForBasesMarksThePullRequestsThatTargetTheBranch(t *testing.T) {
	t.Parallel()
	arrived := pushArrived("main", false)
	arrived.baseTrusted = true

	after, eff := apply(pushBoard(), arrived, applyNow)

	assert.Equal(t, []int{1, 3}, rechecking(after), "a fork's pull request has its base here; one on another base is not marked")
	assert.True(t, eff.wrote)
	assert.Equal(t, CISuccess, after.snap.PullRequests[0].CI, "what the row says is not guessed from the push")
}

func TestApply_AGitHubBasePushNeverTouchesAForgejoPullRequest(t *testing.T) {
	t.Parallel()
	b := pushBoard()
	b.snap.PullRequests = []PullRequest{{Forge: ForgeForgejo, Repo: "o/a", Number: 9, BaseBranch: "main"}}
	arrived := pushArrived("main", false)
	arrived.baseTrusted = true

	after, eff := apply(b, arrived, applyNow)

	assert.Empty(t, rechecking(after))
	assert.False(t, eff.wrote)
}

func TestAggregator_ABasePushMarksOnlyOnItsOwnRecord(t *testing.T) {
	t.Parallel()
	agg := NewAggregator([]Source{})
	agg.board = pushBoard()
	change := RepoChange{Forge: ForgeGitHub, Repo: "o/a", Facts: []Fact{push("main", "abc1234def", "")}}

	agg.comparisons.counts = headReads(trustedAgreements, 0)
	agg.Delivered(change)
	assert.Empty(t, rechecking(agg.board), "a record of heads says nothing of bases")

	agg.comparisons.counts = baseReads(trustedAgreements-1, 0)
	agg.Delivered(change)
	assert.Empty(t, rechecking(agg.board), "too few agreements")

	agg.comparisons.counts = baseReads(trustedAgreements, 1)
	agg.Delivered(change)
	assert.Empty(t, rechecking(agg.board), "one difference ends it")

	agg.comparisons.counts = baseReads(trustedAgreements, 0)
	agg.Delivered(change)
	assert.Equal(t, []int{1, 3}, rechecking(agg.board))
}

func TestAggregator_ABaseRecordDoesNotMarkHeads(t *testing.T) {
	t.Parallel()
	agg := NewAggregator([]Source{})
	agg.board = pushBoard()
	agg.comparisons.counts = baseReads(trustedAgreements, 0)

	agg.Delivered(RepoChange{Forge: ForgeGitHub, Repo: "o/a", Facts: []Fact{push("feature", "abc1234def", "")}})

	assert.Equal(t, []int{2}, rechecking(agg.board), "#2 has the branch as its base; #1, which has it as head, is not marked")
}

func TestAggregator_APushWithNoCommitMarksNoBase(t *testing.T) {
	t.Parallel()
	agg := NewAggregator([]Source{})
	agg.board = pushBoard()
	agg.comparisons.counts = baseReads(trustedAgreements, 0)

	agg.Delivered(RepoChange{Forge: ForgeGitHub, Repo: "o/a", Facts: []Fact{push("main", "", "")}})

	assert.Empty(t, rechecking(agg.board))
}

func TestAggregator_OnePushCountsOnceHoweverManyPullRequestsHaveItsBranchAsBase(t *testing.T) {
	t.Parallel()
	agg := NewAggregator([]Source{})
	f := push("main", "abc1234def", "")

	agg.recordComparisons(baseComparisons(f))
	assert.Equal(t, FactComparisonCount{Agreed: 1}, agg.comparisons.count(f.Forge, factPushBase))

	agg.recordComparisons(baseComparisons(f, 1, 2))
	assert.Equal(t, FactComparisonCount{Agreed: 1, Differed: 1}, agg.comparisons.count(f.Forge, factPushBase))
	assert.Zero(t, agg.comparisons.count(f.Forge, factPushHead), "bases don't count for heads")
}

func TestComparisonLog_TheBaseCountIsNotReportedAndStartsOverWithPushes(t *testing.T) {
	t.Parallel()
	log := comparisonLog{counts: baseReads(1, 0), revisions: map[FactKind]int{FactPush: 1}}

	assert.Empty(t, log.report().Comparisons, "a subset only trust uses")
	assert.Equal(t, 1+forgeComparisonRevisions[comparisonKey{ForgeGitHub, FactPush}], log.rule(comparisonKey{ForgeGitHub, factPushBase}))
}

func TestApply_APushProvenForHeadsAndBasesMarksBoth(t *testing.T) {
	t.Parallel()
	arrived := pushArrived("feature", true)
	arrived.baseTrusted = true

	after, _ := apply(pushBoard(), arrived, applyNow)

	assert.Equal(t, []int{1, 2}, rechecking(after), "#1 has the branch as its head, #2 as its base")
}

func TestApply_ABasePushLeavesAnotherRepositorysPullRequestsUnmarked(t *testing.T) {
	t.Parallel()
	b := pushBoard()
	b.snap.PullRequests = append(b.snap.PullRequests,
		PullRequest{Forge: ForgeGitHub, Repo: "o/b", Number: 9, BaseBranch: "main"})
	arrived := pushArrived("main", false)
	arrived.baseTrusted = true

	after, _ := apply(b, arrived, applyNow)

	assert.Equal(t, []int{1, 3}, rechecking(after), "o/b's main is another branch")
}
