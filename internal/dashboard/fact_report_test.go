package dashboard_test

import (
	"testing"
	"time"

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
	select {
	case snap := <-ch:
		assert.Equal(t, []int{2}, numbers(snap))
	case <-time.After(time.Second):
		t.Fatal("no snapshot pushed after the fact")
	}
	// The other one shares its base, which the merge moved.
	assert.Equal(t, []dashboard.Item{{Kind: dashboard.ItemPullRequest, Repo: "o/r", Number: 2}}, fetch)
}

func TestAggregator_Report_ForgetsAClosedPullRequestsOwnUpdateChoice(t *testing.T) {
	t.Parallel()
	for _, kind := range []dashboard.FactKind{dashboard.FactPullRequestMerged, dashboard.FactPullRequestClosed} {
		lister := &fakeAutoUpdateBranchLister{overrides: map[string]bool{"github/o/r#1": false}}
		agg := dashboard.NewAggregator([]dashboard.Source{&fakeSource{}})
		agg.EnableAutoUpdateBranch(lister)

		agg.Report(dashboard.Fact{Kind: kind, Forge: dashboard.ForgeGitHub, Repo: "o/r", Number: 1})

		assert.Equal(t, []string{"github/o/r#1"}, lister.forgotten)
	}
}
