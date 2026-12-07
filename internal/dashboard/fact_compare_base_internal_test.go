package dashboard

import (
	"testing"

	"github.com/stretchr/testify/assert"
)

// baseRead is a scoped read in which pull request #4 and the fork's #6 target
// release/1.0, at the base commits given.
func baseRead(own, fork string) repoRead {
	b := factBoard()
	prs := b.snap.PullRequests
	prs[3].BaseSHA = own
	prs[5].BaseSHA, prs[5].CrossRepository = fork, true

	return repoRead{forge: ForgeGitHub, seq: 6, fullName: "o/a", branchOK: true, pullRequests: prs, branch: &b.snap.MainBranches[0]}
}

func TestApply_APushIsComparedWithTheBaseCommitOfThePullRequestsOnTheBranch(t *testing.T) {
	t.Parallel()
	f := push("release/1.0", factSHA, "")

	_, eff := apply(pushed(t, f), baseRead(factSHA, factOtherSHA), applyNow)

	assert.Equal(t, []Comparison{
		{Fact: f, Row: ItemPullRequest, Number: 4, Base: true, Stated: factSHA, Read: factSHA},
		{Fact: f, Row: ItemPullRequest, Number: 6, Base: true, Stated: factSHA, Read: factOtherSHA, Differs: true},
	}, eff.compared, "a fork's pull request has its base in this repository")
}

func TestApply_APushIsNotComparedWithABaseCommitNoReadStated(t *testing.T) {
	t.Parallel()

	_, eff := apply(pushed(t, push("release/1.0", factSHA, "")), baseRead("", ""), applyNow)

	assert.Empty(t, eff.compared)
}

func TestApply_APushIsNotComparedWithTheBaseOfAnotherBranchRepoOrForge(t *testing.T) {
	t.Parallel()
	read := baseRead("", "")
	read.pullRequests = []PullRequest{
		{Forge: ForgeGitHub, Repo: "o/a", Number: 4, BaseBranch: "main", BaseSHA: factSHA},
		{Forge: ForgeGitHub, Repo: "o/b", Number: 5, BaseBranch: "release/1.0", BaseSHA: factSHA},
		{Forge: ForgeForgejo, Repo: "o/a", Number: 10, BaseBranch: "release/1.0", BaseSHA: factSHA},
	}

	_, eff := apply(pushed(t, push("release/1.0", factSHA, "")), read, applyNow)

	assert.Empty(t, eff.compared)
}

func TestAggregator_ABaseComparisonIsRecordedAndSaysNothingOfAHead(t *testing.T) {
	t.Parallel()
	agg := NewAggregator([]Source{})
	f := push("release/1.0", factSHA, "")

	agg.recordComparisons([]Comparison{
		{Fact: f, Row: ItemPullRequest, Number: 4, Base: true, Stated: f.Commit, Read: f.Commit},
		{Fact: f, Row: ItemPullRequest, Number: 6, Base: true, Stated: f.Commit, Read: factOtherSHA, Differs: true},
	})

	assert.Equal(t, FactComparisonCount{Agreed: 1, Differed: 1}, agg.FactComparisons(f.Forge, FactPush))
	assert.Equal(t, FactComparisonCount{}, agg.FactComparisons(f.Forge, factPushHead))
}
