package dashboard_test

import (
	"testing"

	"github.com/alrayyes/forge-dashboard/internal/dashboard"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

func TestAggregator_RecordUpToDate(t *testing.T) {
	t.Parallel()

	t.Run("a refused update that says up to date drops behind", func(t *testing.T) {
		t.Parallel()
		pr := botPR("a", true, dashboard.CISuccess)
		pr.MergeStatus = dashboard.MergeUnknown
		agg, _ := botAggregator(t, newBotSource(pr))

		agg.RecordUpToDate(dashboard.ForgeGitHub, "o/r", 7)

		prs := agg.Get().PullRequests
		require.Len(t, prs, 1)
		assert.False(t, prs[0].Behind)
	})

	t.Run("a pull request the snapshot does not hold is ignored", func(t *testing.T) {
		t.Parallel()
		agg, _ := botAggregator(t, newBotSource(botPR("a", true, dashboard.CISuccess)))

		agg.RecordUpToDate(dashboard.ForgeGitHub, "o/r", 99)

		assert.True(t, agg.Get().PullRequests[0].Behind)
	})
}
