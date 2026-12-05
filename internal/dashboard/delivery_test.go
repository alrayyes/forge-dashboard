package dashboard_test

import (
	"testing"

	"github.com/alrayyes/forge-dashboard/internal/dashboard"
	"github.com/stretchr/testify/assert"
)

// forgettingSource is a board with one repository that notes what it is told to
// forget.
type forgettingSource struct {
	fakeSource
	forgotten []dashboard.Fact
}

func (s *forgettingSource) Forget(f dashboard.Fact) { s.forgotten = append(s.forgotten, f) }

func shownRepoSource() *forgettingSource {
	return &forgettingSource{result: dashboard.Result{
		Health: dashboard.ForgeHealth{Forge: dashboard.ForgeGitHub, Reachable: true, RepoCount: 1},
		Repos:  []dashboard.Repo{{Forge: dashboard.ForgeGitHub, FullName: "o/r"}},
		PullRequests: []dashboard.PullRequest{{
			Forge: dashboard.ForgeGitHub, Repo: "o/r", Number: 1,
			BaseBranch: "release-1", HeadBranch: "feature", HeadSHA: "aaaaaaa",
		}},
		MainBranches: []dashboard.MainBranch{{
			Forge: dashboard.ForgeGitHub, FullName: "o/r", Branch: "main",
			LatestRelease: &dashboard.MainBranchRelease{Tag: "v1"},
		}},
	}}
}

func TestAggregator_Delivered(t *testing.T) {
	t.Parallel()

	fact := func(kind dashboard.FactKind, branch, commit string) dashboard.Fact {
		return dashboard.Fact{Kind: kind, Forge: dashboard.ForgeGitHub, Repo: "o/r", Branch: branch, Commit: commit}
	}
	change := func(facts ...dashboard.Fact) dashboard.RepoChange {
		return dashboard.RepoChange{Forge: dashboard.ForgeGitHub, Repo: "o/r", DefaultBranch: "main", Facts: facts}
	}
	draft := func(tag string) dashboard.RepoChange {
		c := change(fact(dashboard.FactRelease, "", ""))
		c.UnlistedTag = tag

		return c
	}
	numbered := func(kind dashboard.FactKind, number int) dashboard.RepoChange {
		f := fact(kind, "", "")
		f.Number = number

		return change(f)
	}
	unfiltered := change(fact(dashboard.FactCheck, "", "bbbbbbb"))
	unfiltered.Unfiltered = true
	elsewhere := change(fact(dashboard.FactPush, "scratch", ""))
	elsewhere.Repo = "o/unseen"

	for name, tc := range map[string]struct {
		change dashboard.RepoChange
		want   bool
	}{
		"nothing happened":                       {change(), false},
		"a repository not on the board":          {elsewhere, true},
		"push to the default branch":             {change(fact(dashboard.FactPush, "main", "")), true},
		"push to a pull request's base":          {change(fact(dashboard.FactPush, "release-1", "")), true},
		"push to a pull request's head":          {change(fact(dashboard.FactPush, "feature", "")), true},
		"push to a branch nothing uses":          {change(fact(dashboard.FactPush, "scratch", "")), false},
		"rule on a branch nothing uses":          {change(fact(dashboard.FactBranchRule, "scratch", "")), false},
		"rule on a pull request's base":          {change(fact(dashboard.FactBranchRule, "release-1", "")), true},
		"rule on the default branch":             {change(fact(dashboard.FactBranchRule, "main", "")), true},
		"rule with a wildcard":                   {change(fact(dashboard.FactBranchRule, "release/*", "")), true},
		"rule on branches not named":             {change(fact(dashboard.FactBranchRule, "", "")), true},
		"two rules, one in use":                  {change(fact(dashboard.FactBranchRule, "scratch", ""), fact(dashboard.FactBranchRule, "release-1", "")), true},
		"run on a pull request's commit":         {change(fact(dashboard.FactCheck, "", "aaaaaaa000000000000000000000000000000000")), true},
		"run on a commit and branch nothing has": {change(fact(dashboard.FactCheck, "", "bbbbbbb"), fact(dashboard.FactPush, "scratch", "")), false},
		"run that can't be told apart":           {unfiltered, true},
		"release":                                {change(fact(dashboard.FactRelease, "", "")), true},
		"advisory":                               {change(fact(dashboard.FactAdvisory, "", "")), true},
		// Not proven to show what the forge shows, so each is fetched as before.
		"review on a shown pull request":   {numbered(dashboard.FactReview, 1), true},
		"review on a pull request unknown": {numbered(dashboard.FactReview, 99), true},
		"comment on a shown pull request":  {numbered(dashboard.FactComment, 1), true},
		"comment on an unknown number":     {numbered(dashboard.FactComment, 99), true},
		"draft release":                    {draft("v2"), false},
		"the shown release made a draft":   {draft("v1"), true},
	} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()
			src := shownRepoSource()
			agg := dashboard.NewAggregator([]dashboard.Source{src})
			agg.Refresh(t.Context())

			assert.Equal(t, tc.want, agg.Delivered(tc.change))
			assert.Equal(t, tc.change.Facts, src.forgotten, "what a source remembers goes whether or not anything shown moves")
		})
	}
}

// With no default-branch row to match, only the delivery says which branch is
// the default one.
func TestAggregator_Delivered_DefaultBranchWithNoStoredRow(t *testing.T) {
	t.Parallel()

	for name, kind := range map[string]dashboard.FactKind{"push": dashboard.FactPush, "branch rule": dashboard.FactBranchRule} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()
			src := shownRepoSource()
			src.result.MainBranches, src.result.PullRequests = nil, nil
			agg := dashboard.NewAggregator([]dashboard.Source{src})
			agg.Refresh(t.Context())

			assert.True(t, agg.Delivered(dashboard.RepoChange{
				Forge: dashboard.ForgeGitHub, Repo: "o/r", DefaultBranch: "main",
				Facts: []dashboard.Fact{{Kind: kind, Forge: dashboard.ForgeGitHub, Repo: "o/r", Branch: "main"}},
			}))
		})
	}
}

func TestAggregator_Delivered_ComparesAPushWithTheNextRead(t *testing.T) {
	t.Parallel()

	for name, tc := range map[string]struct {
		tip  string
		want dashboard.FactComparisonCount
	}{
		"a tip the read agrees with": {"aaaaaaa000000000000000000000000000000000", dashboard.FactComparisonCount{Agreed: 1}},
		"a tip the read differs on":  {"bbbbbbb000000000000000000000000000000000", dashboard.FactComparisonCount{Differed: 1}},
	} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()
			agg := dashboard.NewAggregator([]dashboard.Source{shownRepoSource()})
			agg.Refresh(t.Context())
			before := agg.Get()

			agg.Delivered(dashboard.RepoChange{
				Forge: dashboard.ForgeGitHub, Repo: "o/r", DefaultBranch: "main",
				Facts: []dashboard.Fact{{Kind: dashboard.FactPush, Forge: dashboard.ForgeGitHub, Repo: "o/r", Branch: "feature", Commit: tc.tip}},
			})

			assert.Zero(t, agg.FactComparisons(dashboard.ForgeGitHub, dashboard.FactPush), "nothing is compared before a read")
			assert.Equal(t, before, agg.Get(), "a push shows nothing by itself")

			agg.Refresh(t.Context())

			assert.Equal(t, tc.want, agg.FactComparisons(dashboard.ForgeGitHub, dashboard.FactPush))
			assert.Equal(t, before.PullRequests, agg.Get().PullRequests, "the row shows what the read said")
		})
	}
}

func TestAggregator_Delivered_ReportsOnlyKindsItCompares(t *testing.T) {
	t.Parallel()

	agg := dashboard.NewAggregator([]dashboard.Source{shownRepoSource()})
	agg.Refresh(t.Context())

	agg.Delivered(dashboard.RepoChange{
		Forge: dashboard.ForgeGitHub, Repo: "o/r", DefaultBranch: "main",
		Facts: []dashboard.Fact{{Kind: dashboard.FactPullRequestMerged, Forge: dashboard.ForgeGitHub, Repo: "o/r", Number: 1}},
	})

	assert.Len(t, agg.Get().PullRequests, 1, "a merge is not applied from a delivery here")
}

// A review's verdict is set against the next read and shown nowhere, and the
// delivery still has the repository fetched.
func TestAggregator_Delivered_ComparesAReviewWithTheNextRead(t *testing.T) {
	t.Parallel()

	src := shownRepoSource()
	agg := dashboard.NewAggregator([]dashboard.Source{src})
	agg.Refresh(t.Context())
	before := agg.Get()

	moved := agg.Delivered(dashboard.RepoChange{
		Forge: dashboard.ForgeGitHub, Repo: "o/r", DefaultBranch: "main",
		Facts: []dashboard.Fact{{
			Kind: dashboard.FactReview, Forge: dashboard.ForgeGitHub, Repo: "o/r", Number: 1,
			Verdict: dashboard.VerdictApproved, At: 1,
		}},
	})

	assert.True(t, moved, "an unproven kind is fetched as before")
	assert.Equal(t, before, agg.Get(), "a review shows nothing by itself")

	src.result.PullRequests[0].Review = &dashboard.ReviewState{Decision: dashboard.ReviewRequired}
	agg.Refresh(t.Context())

	assert.Equal(t, dashboard.FactComparisonCount{Differed: 1}, agg.FactComparisons(dashboard.ForgeGitHub, dashboard.FactReview))
}
