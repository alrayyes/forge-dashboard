package dashboard_test

import (
	"testing"

	"github.com/alrayyes/forge-dashboard/internal/dashboard"
	"github.com/stretchr/testify/assert"
)

// A pull request a delivery says was closed, merged or reopened is set against
// the next complete read of its repository: a closed or merged one should no
// longer be listed, a reopened one should be. It shows nothing by itself.
func TestAggregator_Delivered_ComparesAPullRequestStateWithTheNextRead(t *testing.T) {
	t.Parallel()

	for name, tc := range map[string]struct {
		kind   dashboard.FactKind
		listed bool
		want   dashboard.FactComparisonCount
	}{
		"closed and no longer listed": {dashboard.FactPullRequestClosed, false, dashboard.FactComparisonCount{Agreed: 1}},
		"closed and still listed":     {dashboard.FactPullRequestClosed, true, dashboard.FactComparisonCount{Differed: 1}},
		"merged and no longer listed": {dashboard.FactPullRequestMerged, false, dashboard.FactComparisonCount{Agreed: 1}},
		"merged and still listed":     {dashboard.FactPullRequestMerged, true, dashboard.FactComparisonCount{Differed: 1}},
		"reopened and listed":         {dashboard.FactPullRequestReopened, true, dashboard.FactComparisonCount{Agreed: 1}},
		"reopened and not listed":     {dashboard.FactPullRequestReopened, false, dashboard.FactComparisonCount{Differed: 1}},
	} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()
			src := shownRepoSource()
			agg := dashboard.NewAggregator([]dashboard.Source{src})
			agg.Refresh(t.Context())
			before := agg.Get()

			moved := agg.Delivered(dashboard.RepoChange{
				Forge: dashboard.ForgeGitHub, Repo: "o/r", DefaultBranch: "main",
				Facts: []dashboard.Fact{{Kind: tc.kind, Forge: dashboard.ForgeGitHub, Repo: "o/r", Number: 1}},
			})

			assert.True(t, moved, "an unproven kind is fetched as before")
			assert.Equal(t, before.PullRequests, agg.Get().PullRequests, "nothing is shown from the delivery")
			assert.Zero(t, agg.FactComparisons(dashboard.ForgeGitHub, tc.kind), "nothing is compared before a read")

			if !tc.listed {
				src.result.PullRequests = nil
			}
			agg.Refresh(t.Context())

			assert.Equal(t, tc.want, agg.FactComparisons(dashboard.ForgeGitHub, tc.kind))
		})
	}
}

// A pull request a read never listed agrees with its closing, whatever else the
// read lists.
func TestAggregator_Delivered_AClosedPullRequestTheReadNeverListedAgrees(t *testing.T) {
	t.Parallel()

	src := shownRepoSource()
	agg := dashboard.NewAggregator([]dashboard.Source{src})
	agg.Refresh(t.Context())

	agg.Delivered(dashboard.RepoChange{
		Forge: dashboard.ForgeGitHub, Repo: "o/r", DefaultBranch: "main",
		Facts: []dashboard.Fact{{Kind: dashboard.FactPullRequestClosed, Forge: dashboard.ForgeGitHub, Repo: "o/r", Number: 2}},
	})
	agg.Refresh(t.Context())

	assert.Equal(t, dashboard.FactComparisonCount{Agreed: 1}, agg.FactComparisons(dashboard.ForgeGitHub, dashboard.FactPullRequestClosed),
		"#2 is not listed, as a closed one should not be")
}

// A delivery that names no pull request states nothing to compare.
func TestAggregator_Delivered_AStateWithNoPullRequestNumberIsNotCompared(t *testing.T) {
	t.Parallel()

	agg := dashboard.NewAggregator([]dashboard.Source{shownRepoSource()})
	agg.Refresh(t.Context())

	agg.Delivered(dashboard.RepoChange{
		Forge: dashboard.ForgeGitHub, Repo: "o/r", DefaultBranch: "main",
		Facts: []dashboard.Fact{{Kind: dashboard.FactPullRequestClosed, Forge: dashboard.ForgeGitHub, Repo: "o/r"}},
	})
	agg.Refresh(t.Context())

	assert.Zero(t, agg.FactComparisons(dashboard.ForgeGitHub, dashboard.FactPullRequestClosed))
}

// A burst of closed pull requests doesn't push a review out of what is waiting
// for the next read.
func TestAggregator_Delivered_ABurstOfPullRequestStatesKeepsAWaitingReview(t *testing.T) {
	t.Parallel()

	src := shownRepoSource()
	agg := dashboard.NewAggregator([]dashboard.Source{src})
	agg.Refresh(t.Context())
	src.result.PullRequests[0].Review = &dashboard.ReviewState{Decision: dashboard.ReviewRequired}
	facts := []dashboard.Fact{{
		Kind: dashboard.FactReview, Forge: dashboard.ForgeGitHub, Repo: "o/r", Number: 1,
		Verdict: dashboard.VerdictApproved, At: 1,
	}}
	for n := 2; n < 1200; n++ {
		facts = append(facts, dashboard.Fact{Kind: dashboard.FactPullRequestClosed, Forge: dashboard.ForgeGitHub, Repo: "o/r", Number: n})
	}

	agg.Delivered(dashboard.RepoChange{Forge: dashboard.ForgeGitHub, Repo: "o/r", DefaultBranch: "main", Facts: facts})
	agg.Refresh(t.Context())

	reviews := agg.FactComparisons(dashboard.ForgeGitHub, dashboard.FactReview)
	assert.Equal(t, 1, reviews.Agreed+reviews.Differed)
}
