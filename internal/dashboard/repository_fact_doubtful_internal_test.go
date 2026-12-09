package dashboard

import (
	"testing"

	"github.com/stretchr/testify/assert"
)

func releasePublished(trusted bool) factArrived {
	return factArrived{
		fact:    Fact{Kind: FactRelease, Forge: ForgeGitHub, Repo: "o/a", Tag: "v2", At: thenUnix},
		seq:     10,
		trusted: trusted,
	}
}

func alertOpened(trusted bool) factArrived {
	return factArrived{
		fact:    Fact{Kind: FactAdvisory, Forge: ForgeGitHub, Repo: "o/a", Number: 3, Severity: SeverityHigh, At: thenUnix},
		seq:     10,
		trusted: trusted,
	}
}

func ruleChanged(trusted bool) factArrived {
	return factArrived{
		fact: Fact{
			Kind: FactBranchRule, Forge: ForgeGitHub, Repo: "o/a", Rule: "main", Branch: "main",
			UpToDate: UpToDateRequired, At: thenUnix,
		},
		seq:     10,
		trusted: trusted,
	}
}

func ruleMarkBoard() board {
	b := mainRecheckBoard()
	b.snap.PullRequests[0].BaseBranch = "main"
	b.snap.PullRequests[1].BaseBranch = "dev"

	return b
}

func TestApply_AProvenReleaseFactMarksTheMainBranchAndKeepsWhatWasRead(t *testing.T) {
	t.Parallel()
	row := mainRecheckRow()
	row.LatestRelease = &MainBranchRelease{Tag: "v1"}
	before := mainRecheckBoard()
	before.snap.MainBranches = []MainBranch{row}

	after, eff := apply(before, releasePublished(true), applyNow)

	got := after.snap.MainBranches[0]
	assert.True(t, got.Rechecking)
	assert.True(t, eff.wrote)
	assert.Equal(t, []Item{{Kind: ItemMainBranch, Repo: "o/a"}}, eff.fetch)
	assert.Equal(t, "v1", got.LatestRelease.Tag, "what the payload does not prove stays as read")
	assert.False(t, before.snap.MainBranches[0].Rechecking, "the board given is left alone")
}

func TestApply_AnUnprovenRepositoryFactShowsNothingAndStillFetches(t *testing.T) {
	t.Parallel()
	for name, tc := range map[string]struct {
		fact  factArrived
		board board
		item  Item
	}{
		"release":  {releasePublished(false), mainRecheckBoard(), Item{Kind: ItemMainBranch, Repo: "o/a"}},
		"advisory": {alertOpened(false), mainRecheckBoard(), Item{Kind: ItemMainBranch, Repo: "o/a"}},
		"rule":     {ruleChanged(false), ruleMarkBoard(), Item{Kind: ItemPullRequest, Repo: "o/a", Number: 1}},
	} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()

			after, eff := apply(tc.board, tc.fact, applyNow)

			assert.False(t, after.snap.MainBranches[0].Rechecking)
			assert.Empty(t, rechecking(after))
			assert.Contains(t, eff.fetch, tc.item)
		})
	}
}

func TestApply_AProvenAdvisoryFactMarksTheMainBranch(t *testing.T) {
	t.Parallel()

	after, eff := apply(mainRecheckBoard(), alertOpened(true), applyNow)

	assert.True(t, after.snap.MainBranches[0].Rechecking)
	assert.Equal(t, []Item{{Kind: ItemMainBranch, Repo: "o/a"}}, eff.fetch)
}

func TestApply_AProvenRuleFactMarksOnlyThePullRequestsOnItsBase(t *testing.T) {
	t.Parallel()

	after, eff := apply(ruleMarkBoard(), ruleChanged(true), applyNow)

	assert.Equal(t, []int{1}, rechecking(after))
	assert.Equal(t, []Item{{Kind: ItemPullRequest, Repo: "o/a", Number: 1}}, eff.fetch)
}

func TestApply_AProvenFactThatStatesNothingMarksNothing(t *testing.T) {
	t.Parallel()
	draft := releasePublished(true)
	draft.fact.Tag = ""
	closed := alertOpened(true)
	closed.fact.Severity = ""
	wildcard := ruleChanged(true)
	wildcard.fact.Rule = "release/*"

	for name, c := range map[string]factArrived{"release": draft, "advisory": closed, "rule": wildcard} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()

			after, _ := apply(ruleMarkBoard(), c, applyNow)

			assert.False(t, after.snap.MainBranches[0].Rechecking)
			assert.Empty(t, rechecking(after))
		})
	}
}

func TestAggregator_ARepositoryFactMarksARowOnlyOnceItsOwnKindIsProven(t *testing.T) {
	for name, tc := range map[string]struct {
		proven FactKind
		fact   Fact
		want   bool
	}{
		"release proven":         {FactRelease, releasePublished(false).fact, true},
		"advisory proven":        {FactAdvisory, alertOpened(false).fact, true},
		"another kind proven":    {FactAdvisory, releasePublished(false).fact, false},
		"visibility is no proof": {FactVisibility, alertOpened(false).fact, false},
	} {
		t.Run(name, func(t *testing.T) {
			agg := NewAggregator(nil)
			agg.board = mainRecheckBoard()
			agg.comparisons.counts = map[comparisonKey]FactComparisonCount{{ForgeGitHub, tc.proven}: {Agreed: trustedAgreements}}

			agg.Delivered(RepoChange{Forge: ForgeGitHub, Repo: "o/a", Facts: []Fact{tc.fact}})

			assert.Equal(t, tc.want, agg.snap.MainBranches[0].Rechecking)
		})
	}
}
