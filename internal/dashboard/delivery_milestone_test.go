package dashboard_test

import (
	"testing"

	"github.com/alrayyes/forge-dashboard/internal/dashboard"
	"github.com/stretchr/testify/assert"
)

// A milestone delivery names no row, but issue rows show their milestone, so
// the repository is still read.
func TestAggregator_Delivered_AMilestoneStillFetches(t *testing.T) {
	t.Parallel()
	agg := dashboard.NewAggregator([]dashboard.Source{shownRepoSource()})
	agg.Refresh(t.Context())

	moved := agg.Delivered(dashboard.RepoChange{
		Forge: dashboard.ForgeGitHub, Repo: "o/r", Milestone: &dashboard.MilestoneDelivery{Number: 3},
	})

	assert.True(t, moved)
}

// A change that only marks the milestones stale names no row and fetches
// nothing.
func TestAggregator_Delivered_NothingNamedFetchesNothing(t *testing.T) {
	t.Parallel()
	agg := dashboard.NewAggregator([]dashboard.Source{shownRepoSource()})
	agg.Refresh(t.Context())

	assert.False(t, agg.Delivered(dashboard.RepoChange{Forge: dashboard.ForgeGitHub, Repo: "o/r", MilestonesStale: true}))
}
