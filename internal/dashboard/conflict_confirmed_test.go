package dashboard_test

import (
	"testing"

	"github.com/alrayyes/forge-dashboard/internal/dashboard"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

func unconfirmedConflictPR() dashboard.PullRequest {
	no := false
	pr := botPR("a", true, dashboard.CIFailure)
	pr.MergeStatus = dashboard.MergeConflicting
	pr.ConflictConfirmed = &no

	return pr
}

func TestAggregator_RecordConflictConfirmed(t *testing.T) {
	t.Parallel()

	t.Run("a refused update turns an unconfirmed conflict into a confirmed one", func(t *testing.T) {
		t.Parallel()
		agg, _ := botAggregator(t, newBotSource(unconfirmedConflictPR()))

		agg.RecordConflictConfirmed(dashboard.ForgeGitHub, "o/r", 7)

		prs := agg.Get().PullRequests
		require.Len(t, prs, 1)
		require.NotNil(t, prs[0].ConflictConfirmed)
		assert.True(t, *prs[0].ConflictConfirmed)
	})

	t.Run("a refused update on a row still checking makes it a confirmed conflict", func(t *testing.T) {
		t.Parallel()
		checking := botPR("a", true, dashboard.CIFailure)
		checking.MergeStatus = dashboard.MergeChecking
		agg, _ := botAggregator(t, newBotSource(checking))

		agg.RecordConflictConfirmed(dashboard.ForgeGitHub, "o/r", 7)

		prs := agg.Get().PullRequests
		require.Len(t, prs, 1)
		assert.Equal(t, dashboard.MergeConflicting, prs[0].MergeStatus)
		require.NotNil(t, prs[0].ConflictConfirmed)
		assert.True(t, *prs[0].ConflictConfirmed)
	})

	t.Run("a pull request the snapshot does not hold is ignored", func(t *testing.T) {
		t.Parallel()
		agg, _ := botAggregator(t, newBotSource(unconfirmedConflictPR()))

		agg.RecordConflictConfirmed(dashboard.ForgeGitHub, "o/r", 99)

		prs := agg.Get().PullRequests
		require.NotNil(t, prs[0].ConflictConfirmed)
		assert.False(t, *prs[0].ConflictConfirmed)
	})

	t.Run("a row that is not conflicting is left alone", func(t *testing.T) {
		t.Parallel()
		agg, _ := botAggregator(t, newBotSource(botPR("a", true, dashboard.CIFailure)))

		agg.RecordConflictConfirmed(dashboard.ForgeGitHub, "o/r", 7)

		prs := agg.Get().PullRequests
		assert.Nil(t, prs[0].ConflictConfirmed)
		assert.NotEqual(t, dashboard.MergeConflicting, prs[0].MergeStatus)
	})
}
