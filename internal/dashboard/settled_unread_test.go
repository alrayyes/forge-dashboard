package dashboard_test

import (
	"context"
	"sync"
	"sync/atomic"
	"testing"
	"time"

	"github.com/alrayyes/forge-dashboard/internal/dashboard"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

// patchySource lists pull requests 1 and 2 of o/r, except when spoil changes
// what a read answers.
type patchySource struct {
	mu    sync.Mutex
	spoil func(dashboard.Result) dashboard.Result
	n     int
}

func (s *patchySource) Forge() dashboard.Forge { return dashboard.ForgeGitHub }

func (s *patchySource) Fetch(context.Context) dashboard.Result {
	s.mu.Lock()
	defer s.mu.Unlock()
	s.n++
	res := dashboard.Result{
		Health: dashboard.ForgeHealth{Forge: dashboard.ForgeGitHub, Reachable: true},
		PullRequests: []dashboard.PullRequest{
			{Forge: dashboard.ForgeGitHub, Repo: "o/r", Number: 1},
			{Forge: dashboard.ForgeGitHub, Repo: "o/r", Number: 2},
		},
	}
	if s.spoil != nil {
		return s.spoil(res)
	}

	return res
}

func (s *patchySource) set(spoil func(dashboard.Result) dashboard.Result) {
	s.mu.Lock()
	defer s.mu.Unlock()
	s.spoil = spoil
}

func (s *patchySource) reads() int {
	s.mu.Lock()
	defer s.mu.Unlock()

	return s.n
}

// A read that never got an item from the forge says nothing about whether the
// forge still lists it, so it must not forget a held removal.
func TestAggregator_MarkSettled_SurvivesAReadThatDidNotCoverIt(t *testing.T) {
	t.Parallel()

	reads := map[string]func(dashboard.Result) dashboard.Result{
		"the forge could not be read": func(dashboard.Result) dashboard.Result {
			return dashboard.Result{Health: dashboard.ForgeHealth{Forge: dashboard.ForgeGitHub}}
		},
		"the repo's pull requests could not be read": func(r dashboard.Result) dashboard.Result {
			r.PullRequests = nil
			r.FailedRepos = []dashboard.FailedRepo{{FullName: "o/r", PullRequests: true}}

			return r
		},
		"the repo was skipped as unchanged": func(r dashboard.Result) dashboard.Result {
			r.PullRequests = nil
			r.Unchanged = []string{"o/r"}

			return r
		},
	}
	for name, spoil := range reads {
		t.Run(name, func(t *testing.T) {
			t.Parallel()
			src := &patchySource{}
			agg := dashboard.NewAggregator([]dashboard.Source{src})
			agg.Refresh(t.Context())
			agg.MarkSettled(dashboard.ForgeGitHub, "o/r", 1)

			src.set(spoil)
			agg.Refresh(t.Context())
			src.set(nil)
			agg.Refresh(t.Context())

			assert.ElementsMatch(t, []int{2}, numbers(agg.Get()))
		})
	}
}

// The CI poll asks about single pull requests, so what it merges is not a list
// of the repo's pull requests either.
func TestAggregator_MarkSettled_SurvivesACIPoll(t *testing.T) {
	t.Parallel()

	src := newBatchSource()
	src.setRepo("o/r", []dashboard.PullRequest{pendingPR("o/r", 1), pendingPR("o/r", 2)})
	agg := dashboard.NewAggregator([]dashboard.Source{src})
	agg.Refresh(t.Context())
	agg.MarkSettled(dashboard.ForgeGitHub, "o/r", 1)

	agg.PollCI(t.Context())
	agg.Refresh(t.Context())

	assert.ElementsMatch(t, []int{2}, numbers(agg.Get()))
}

// The settle window still ends a hold that no read ever covers.
func TestAggregator_MarkSettled_WindowEndsAHoldNoReadCovers(t *testing.T) {
	t.Parallel()

	src := &patchySource{}
	agg := dashboard.NewAggregator([]dashboard.Source{src}, dashboard.WithSettleWindow(time.Nanosecond))
	agg.Refresh(t.Context())
	agg.MarkSettled(dashboard.ForgeGitHub, "o/r", 1)

	src.set(func(r dashboard.Result) dashboard.Result {
		r.PullRequests = nil
		r.Unchanged = []string{"o/r"}

		return r
	})
	time.Sleep(time.Millisecond)
	agg.Refresh(t.Context())
	src.set(nil)
	agg.Refresh(t.Context())

	assert.ElementsMatch(t, []int{1, 2}, numbers(agg.Get()))
}

// A forge held back on its budget isn't asked, so that refresh forgets nothing.
func TestAggregator_MarkSettled_SurvivesAReadHeldForBudget(t *testing.T) {
	t.Parallel()

	var skew atomic.Int64
	clock := func() time.Time { return time.Now().Add(time.Duration(skew.Load())) }
	resets := time.Now().Add(time.Hour)
	src := &patchySource{}
	src.set(func(r dashboard.Result) dashboard.Result {
		r.Health.RateLimitGraphQL = &dashboard.RateLimit{Limit: 5000, Remaining: 0, ResetsAt: resets}

		return r
	})
	agg := dashboard.NewAggregator([]dashboard.Source{src}, dashboard.WithClock(clock))
	agg.Refresh(t.Context())
	agg.MarkSettled(dashboard.ForgeGitHub, "o/r", 1)

	agg.Refresh(t.Context())
	require.Equal(t, 1, src.reads(), "the budget is spent, so the forge is not asked")
	skew.Store(int64(2 * time.Hour))
	src.set(nil)
	agg.Refresh(t.Context())

	assert.ElementsMatch(t, []int{2}, numbers(agg.Get()))
}

// A one-repo read gets the forge's list of that repo, so it ends the hold.
func TestAggregator_MarkSettled_AOneRepoReadThatNoLongerListsItEndsTheHold(t *testing.T) {
	t.Parallel()

	one := dashboard.PullRequest{Forge: dashboard.ForgeGitHub, Repo: "o/r", Number: 1}
	two := dashboard.PullRequest{Forge: dashboard.ForgeGitHub, Repo: "o/r", Number: 2}
	src := newFakeRepoRefresherSource()
	src.setRepo("o/r", []dashboard.PullRequest{one, two})
	agg := dashboard.NewAggregator([]dashboard.Source{src})
	agg.Refresh(t.Context())
	agg.MarkSettled(dashboard.ForgeGitHub, "o/r", 1)

	src.setRepo("o/r", []dashboard.PullRequest{two})
	require.True(t, agg.RefreshRepo(t.Context(), dashboard.ForgeGitHub, "o", "r", "o/r"))
	src.setRepo("o/r", []dashboard.PullRequest{one, two})
	agg.Refresh(t.Context())

	assert.ElementsMatch(t, []int{1, 2}, numbers(agg.Get()))
}

// Failing to list a repo's issues says nothing against its pull request list.
func TestAggregator_MarkSettled_AReadThatOnlyMissedIssuesStillCovers(t *testing.T) {
	t.Parallel()

	src := &patchySource{}
	agg := dashboard.NewAggregator([]dashboard.Source{src})
	agg.Refresh(t.Context())
	agg.MarkSettled(dashboard.ForgeGitHub, "o/r", 1)

	src.set(func(r dashboard.Result) dashboard.Result {
		r.PullRequests = r.PullRequests[1:]
		r.FailedRepos = []dashboard.FailedRepo{{FullName: "o/r", Issues: true}}

		return r
	})
	agg.Refresh(t.Context())
	src.set(nil)
	agg.Refresh(t.Context())

	assert.ElementsMatch(t, []int{1, 2}, numbers(agg.Get()))
}
