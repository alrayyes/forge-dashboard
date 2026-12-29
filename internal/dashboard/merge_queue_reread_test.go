package dashboard_test

import (
	"context"
	"errors"
	"slices"
	"sync"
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
	// Past the delivery's own read, short of the second one.
	f.clock.Advance(5 * time.Second)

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

// queue shows the fixture's pull requests of numbers waiting in the merge
// queue, at the place given for each.
func (f *targetFixture) queue(places map[int]int) {
	rows := slices.Clone(f.agg.Get().PullRequests)
	for i := range rows {
		if at, ok := places[rows[i].Number]; ok {
			rows[i].MergeQueuePlace = &dashboard.MergeQueuePlace{State: dashboard.MergeQueueQueued, Position: at}
		}
	}
	f.src.setRepo(tfRepo, rows)
}

// moved delivers a queue movement naming the pull requests of numbers.
func (f *targetFixture) moved(ctx context.Context, numbers ...int) bool {
	c := dashboard.RepoChange{Forge: dashboard.ForgeGitHub, Repo: tfRepo, DefaultBranch: "main", QueueMoved: true}
	for _, n := range numbers {
		c.Facts = append(c.Facts, dashboard.Fact{Kind: dashboard.FactPullRequestChanged, Forge: dashboard.ForgeGitHub, Repo: tfRepo, Number: n})
	}

	return f.agg.RefreshTargetedDebounced(ctx, c, "o", "a")
}

func (f *targetFixture) position(number int) int {
	for _, pr := range f.agg.Get().PullRequests {
		if pr.Number == number && pr.MergeQueuePlace != nil {
			return pr.MergeQueuePlace.Position
		}
	}

	return 0
}

func queuedFixture(t *testing.T, opts ...dashboard.AggregatorOption) *targetFixture {
	t.Helper()

	f := newTargetFixture(t, opts...)
	f.queue(map[int]int{1: 1, 3: 2})
	f.agg.Refresh(t.Context())

	return f
}

// The second read takes what deliveries named, which can be nothing while rows
// are queued.
func TestTargetedFetch_AMovedMergeQueueNamingNoPullRequestStillRereadsTheQueuedRows(t *testing.T) {
	t.Parallel()
	f := queuedFixture(t)

	require.False(t, f.moved(t.Context()))
	f.clock.Advance(time.Minute)

	require.Equal(t, []int{1, 3}, f.askedAbout())
}

// A merge's closed delivery and its dequeued one arrive in either order.
func TestTargetedFetch_AMergedQueueEntryHasTheOthersReadAgain(t *testing.T) {
	t.Parallel()

	for name, closedFirst := range map[string]bool{"closed then dequeued": true, "dequeued then closed": false} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()
			f := queuedFixture(t)
			merged := dashboard.Fact{Kind: dashboard.FactPullRequestMerged, Forge: dashboard.ForgeGitHub, Repo: tfRepo, Number: 1}

			if closedFirst {
				f.agg.Report(merged)
				require.False(t, f.moved(t.Context(), 1), "the caller reads the repository")
			} else {
				require.True(t, f.moved(t.Context(), 1))
				f.agg.Report(merged)
			}
			f.clock.Advance(5 * time.Second)
			f.queue(map[int]int{3: 1})
			f.clock.Advance(25 * time.Second)

			require.Equal(t, []int{3}, f.askedAbout())
			require.Equal(t, 1, f.position(3))
		})
	}
}

func TestTargetedFetch_ABurstOfQueueMovementIsReadAgainOnce(t *testing.T) {
	t.Parallel()
	f := queuedFixture(t)

	f.moved(t.Context(), 1)
	f.clock.Advance(time.Second)
	f.moved(t.Context(), 3)
	f.clock.Advance(time.Minute)

	require.Equal(t, 2, f.src.batchCount(), "one read for the deliveries and one after them")
}

type budgetedTargetSource struct {
	*targetSource

	mu   sync.Mutex
	rest *dashboard.RateLimit
}

func (s *budgetedTargetSource) LatestBudgets(string, string) (graphQL, rest *dashboard.RateLimit) {
	s.mu.Lock()
	defer s.mu.Unlock()

	return nil, s.rest
}

func TestTargetedFetch_AMovedMergeQueueIsNotReadAgainWhileTheBudgetIsHeld(t *testing.T) {
	t.Parallel()
	f := queuedFixture(t)
	src := &budgetedTargetSource{targetSource: f.src}
	f.agg = dashboard.NewAggregator([]dashboard.Source{src}, dashboard.WithClock(f.clock.Now), dashboard.WithDebounceTimer(f.clock.After))
	f.agg.Refresh(t.Context())
	f.moved(t.Context(), 1)
	f.clock.Advance(5 * time.Second)
	require.Equal(t, 1, f.src.batchCount())

	src.mu.Lock()
	src.rest = &dashboard.RateLimit{Limit: 5000, Remaining: 3, ResetsAt: f.clock.Now().Add(time.Hour)}
	src.mu.Unlock()
	f.clock.Advance(time.Minute)

	require.Equal(t, 1, f.src.batchCount())
}

func TestTargetedFetch_AFailedSecondQueueReadFallsBackToTheRepository(t *testing.T) {
	t.Parallel()
	f := queuedFixture(t)
	f.moved(t.Context(), 1)
	f.clock.Advance(5 * time.Second)
	require.Zero(t, f.src.repoFetchCallCount(tfRepo))

	f.src.err = errors.New("502")
	f.clock.Advance(20 * time.Second)
	f.clock.Advance(time.Minute)

	require.Equal(t, 1, f.src.repoFetchCallCount(tfRepo))
}

func TestTargetedFetch_ShuttingDownDropsAPendingSecondQueueRead(t *testing.T) {
	t.Parallel()
	owner, stop := context.WithCancel(t.Context())
	f := queuedFixture(t, dashboard.WithDebounceOwner(owner))
	f.moved(t.Context(), 1)
	f.clock.Advance(5 * time.Second)

	stop()
	require.Eventually(t, func() bool { return f.clock.Pending() == 0 }, time.Second, time.Millisecond)
	f.clock.Advance(time.Minute)

	require.Equal(t, 1, f.src.batchCount())
}
