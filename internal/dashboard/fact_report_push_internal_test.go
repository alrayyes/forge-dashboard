package dashboard

import (
	"testing"

	"github.com/stretchr/testify/assert"
)

// A push is trusted on two records of their own, so the report states both on
// the push's row.
func TestFactReport_APushStatesItsHeadAndBaseRecords(t *testing.T) {
	t.Parallel()
	a := NewAggregator(nil)
	push := Fact{Kind: FactPush, Forge: ForgeGitHub, Repo: "o/a", Branch: "f", Commit: "abc1234"}
	other := push
	other.Commit = "def5678"

	a.recordComparisons([]Comparison{
		{Fact: push, Row: ItemPullRequest, Number: 1},
		{Fact: push, Row: ItemPullRequest, Number: 2, Base: true},
		{Fact: other, Row: ItemPullRequest, Number: 2, Base: true, Differs: true},
	})
	a.recordComparisons([]Comparison{{Fact: Fact{Kind: FactPush, Forge: ForgeForgejo, Repo: "o/a"}, Row: ItemMainBranch}})

	got := a.FactReport().Comparisons
	assert.Len(t, got, 2, "heads and bases are no kinds of their own")
	assert.Nil(t, got[0].PullRequestHeads, "nothing compared with a pull request")
	assert.Nil(t, got[0].PullRequestBases)
	assert.Equal(t, &FactComparisonCount{Agreed: 1}, got[1].PullRequestHeads)
	assert.Equal(t, &FactComparisonCount{Agreed: 1, Differed: 1}, got[1].PullRequestBases)
}
