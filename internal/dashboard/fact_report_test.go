package dashboard_test

import (
	"testing"

	"github.com/alrayyes/forge-dashboard/internal/dashboard"
	"github.com/stretchr/testify/assert"
)

func TestAggregator_Report(t *testing.T) {
	t.Parallel()
	src := &listingSource{}
	src.list(1, 2)
	agg := dashboard.NewAggregator([]dashboard.Source{src})
	agg.Refresh(t.Context())
	ch, unsubscribe := agg.Subscribe()
	defer unsubscribe()

	fetch := agg.Report(dashboard.Fact{Kind: dashboard.FactPullRequestMerged, Forge: dashboard.ForgeGitHub, Repo: "o/r", Number: 1})

	assert.Equal(t, []int{2}, numbers(agg.Get()))
	assert.Equal(t, []int{2}, numbers(<-ch))
	// The other one shares its base, which the merge moved.
	assert.Equal(t, []dashboard.Item{{Kind: dashboard.ItemPullRequest, Repo: "o/r", Number: 2}}, fetch)
}
