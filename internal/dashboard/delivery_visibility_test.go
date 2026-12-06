package dashboard_test

import (
	"testing"

	"github.com/alrayyes/forge-dashboard/internal/dashboard"
	"github.com/stretchr/testify/assert"
)

// A visibility a delivery states is set against the next complete read of the
// forge's repositories, and the record says how often the two agreed. Each
// forge's record is its own.
func TestAggregator_Delivered_CountsAVisibilityAgainstTheNextRead(t *testing.T) {
	t.Parallel()

	for name, tc := range map[string]struct {
		read dashboard.Visibility
		want dashboard.FactComparisonCount
	}{
		"a read that agrees":  {dashboard.VisibilityPrivate, dashboard.FactComparisonCount{Agreed: 1}},
		"a read that differs": {dashboard.VisibilityPublic, dashboard.FactComparisonCount{Differed: 1}},
		// Only a guard: it passes without any visibility code.
		"a read with no visibility": {"", dashboard.FactComparisonCount{}},
	} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()
			src := shownRepoSource()
			agg := dashboard.NewAggregator([]dashboard.Source{src})
			agg.Refresh(t.Context())

			stated := dashboard.Fact{Kind: dashboard.FactVisibility, Forge: dashboard.ForgeGitHub, Repo: "o/r", Visibility: dashboard.VisibilityPrivate, At: 1796119200}
			agg.Delivered(dashboard.RepoChange{Forge: dashboard.ForgeGitHub, Repo: "o/r", DefaultBranch: "main", Facts: []dashboard.Fact{stated}})
			src.result.Repos[0].Visibility = tc.read
			agg.Refresh(t.Context())

			assert.Equal(t, tc.want, agg.FactComparisons(dashboard.ForgeGitHub, dashboard.FactVisibility))
			assert.Equal(t, dashboard.FactComparisonCount{}, agg.FactComparisons(dashboard.ForgeForgejo, dashboard.FactVisibility))
		})
	}
}

// A statement of a repository the board doesn't list is not a record of
// anything: the read that doesn't list it drops it.
func TestAggregator_Delivered_AVisibilityOfARepositoryNoReadListsIsNotCounted(t *testing.T) {
	t.Parallel()
	src := shownRepoSource()
	agg := dashboard.NewAggregator([]dashboard.Source{src})
	agg.Refresh(t.Context())

	stated := dashboard.Fact{Kind: dashboard.FactVisibility, Forge: dashboard.ForgeGitHub, Repo: "o/gone", Visibility: dashboard.VisibilityPrivate}
	agg.Delivered(dashboard.RepoChange{Forge: dashboard.ForgeGitHub, Repo: "o/gone", Facts: []dashboard.Fact{stated}})
	agg.Refresh(t.Context())

	assert.Equal(t, dashboard.FactComparisonCount{}, agg.FactComparisons(dashboard.ForgeGitHub, dashboard.FactVisibility))
}
