package dashboard_test

import (
	"testing"
	"time"

	"github.com/alrayyes/forge-dashboard/internal/dashboard"
	"github.com/stretchr/testify/require"
)

// One pull request entering or leaving the queue moves the ones behind it, and
// nothing is delivered about them.
func TestTargetedFetch_AMovedMergeQueueRereadsTheQueuedRows(t *testing.T) {
	t.Parallel()

	f := newTargetFixture(t)
	rows := f.agg.Get().PullRequests
	for i := range rows {
		if rows[i].Number == 3 {
			rows[i].MergeQueuePlace = &dashboard.MergeQueuePlace{State: dashboard.MergeQueueQueued, Position: 2}
		}
	}
	f.src.setRepo(tfRepo, rows)
	f.agg.Refresh(t.Context())

	require.True(t, f.agg.RefreshTargetedDebounced(t.Context(), dashboard.RepoChange{
		Forge: dashboard.ForgeGitHub, Repo: tfRepo, DefaultBranch: "main", QueueMoved: true,
		Facts: []dashboard.Fact{{Kind: dashboard.FactPullRequestChanged, Forge: dashboard.ForgeGitHub, Repo: tfRepo, Number: 1}},
	}, "o", "a"))
	f.clock.Advance(time.Minute)

	f.wantTargeted(t, true, []int{1, 2, 3}, 0)
}
