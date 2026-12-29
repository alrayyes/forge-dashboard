package dashboard_test

import (
	"slices"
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

// GitHub renumbers its queue after it sends the delivery, and sends nothing
// once it has, so the read the delivery causes can come too soon.
func TestTargetedFetch_AMovedMergeQueueIsReadAgainOnceGitHubHasRenumberedIt(t *testing.T) {
	t.Parallel()

	for name, early := range map[string]*dashboard.MergeQueuePlace{
		"an old position":      {State: dashboard.MergeQueueQueued, Position: 2},
		"not yet in the queue": nil,
	} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()

			f := newTargetFixture(t)
			rows := slices.Clone(f.agg.Get().PullRequests)
			third := slices.IndexFunc(rows, func(pr dashboard.PullRequest) bool { return pr.Number == 3 })
			rows[third].MergeQueuePlace = early
			f.src.setRepo(tfRepo, rows)
			f.agg.Refresh(t.Context())

			require.True(t, f.agg.RefreshTargetedDebounced(t.Context(), dashboard.RepoChange{
				Forge: dashboard.ForgeGitHub, Repo: tfRepo, DefaultBranch: "main", QueueMoved: true,
				Facts: []dashboard.Fact{{Kind: dashboard.FactPullRequestChanged, Forge: dashboard.ForgeGitHub, Repo: tfRepo, Number: 3}},
			}, "o", "a"))
			f.clock.Advance(5 * time.Second)

			renumbered := slices.Clone(rows)
			renumbered[third].MergeQueuePlace = &dashboard.MergeQueuePlace{State: dashboard.MergeQueueQueued, Position: 1}
			f.src.setRepo(tfRepo, renumbered)
			f.clock.Advance(25 * time.Second)

			got := f.agg.Get().PullRequests
			i := slices.IndexFunc(got, func(pr dashboard.PullRequest) bool { return pr.Number == 3 })
			require.NotNil(t, got[i].MergeQueuePlace)
			require.Equal(t, 1, got[i].MergeQueuePlace.Position)
		})
	}
}
