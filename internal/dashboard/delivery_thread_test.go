package dashboard_test

import (
	"testing"

	"github.com/alrayyes/forge-dashboard/internal/dashboard"
	"github.com/stretchr/testify/assert"
)

// A thread opened again is set against the open threads of the next read, and
// shown nowhere.
func TestAggregator_Delivered_ComparesAnUnresolvedThreadWithTheNextRead(t *testing.T) {
	t.Parallel()

	src := shownRepoSource()
	agg := dashboard.NewAggregator([]dashboard.Source{src})
	agg.Refresh(t.Context())
	before := agg.Get()

	agg.Delivered(dashboard.RepoChange{
		Forge: dashboard.ForgeGitHub, Repo: "o/r", DefaultBranch: "main",
		Facts: []dashboard.Fact{{
			Kind: dashboard.FactReview, Forge: dashboard.ForgeGitHub, Repo: "o/r", Number: 1,
			Thread: dashboard.ThreadUnresolved,
		}},
	})

	assert.Equal(t, before, agg.Get(), "a thread shows nothing by itself")

	open := 1
	src.result.PullRequests[0].UnresolvedThreads = &open
	agg.Refresh(t.Context())

	assert.Equal(t, dashboard.FactComparisonCount{Agreed: 1}, agg.FactComparisons(dashboard.ForgeGitHub, "reviewThread"))
}
