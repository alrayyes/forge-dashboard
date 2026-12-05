package dashboard_test

import (
	"context"
	"sync/atomic"
	"testing"
	"time"

	"github.com/alrayyes/forge-dashboard/internal/dashboard"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

// storedRead is the last full read time the cache holds for the test forge.
func storedRead(t *testing.T, cache *memSnapshotCache) time.Time {
	t.Helper()

	at, err := cache.LoadSnapshotRead(t.Context(), dashboard.ForgeGitHub, "")
	require.NoError(t, err)

	return at
}

// A pass that held the old rows read nothing, so it must not move the stored
// time of the forge's last full read.
func TestAggregator_AHeldUpstreamErrorLeavesTheStoredReadTime(t *testing.T) {
	t.Parallel()

	cache := &memSnapshotCache{}
	src := &answeringBadly{}
	agg := dashboard.NewAggregator([]dashboard.Source{src}, dashboard.WithSnapshotCache(cache))
	agg.Refresh(t.Context())
	before := storedRead(t, cache)
	require.False(t, before.IsZero())

	src.set(dashboard.ForgeErrorUpstream)
	agg.Refresh(t.Context())
	require.True(t, health(agg.Get(), dashboard.ForgeGitHub).Reachable, "the 5xx is held")

	assert.True(t, storedRead(t, cache).Equal(before))
}

func TestAggregator_AMissedPassLeavesTheStoredReadTime(t *testing.T) {
	t.Parallel()

	timers := newFakeTimers()
	cache := &memSnapshotCache{}
	src := newHangingSource(dashboard.ForgeGitHub, 1)
	t.Cleanup(src.unblock)
	agg := dashboard.NewAggregator(
		[]dashboard.Source{src},
		dashboard.WithSnapshotCache(cache),
		dashboard.WithClock(timers.Now),
		dashboard.WithFetchDeadline(time.Minute, timers.After),
		dashboard.WithUserFetchDeadline(time.Minute),
	)
	agg.Refresh(t.Context())
	<-src.served
	before := storedRead(t, cache)
	require.False(t, before.IsZero())

	missOnce(t, agg, src, timers)
	require.Equal(t, dashboard.ForgeCauseSlow, health(agg.Get(), dashboard.ForgeGitHub).Cause)

	assert.True(t, storedRead(t, cache).Equal(before))
}

func TestAggregator_APassHeldOnTheBudgetLeavesTheStoredReadTime(t *testing.T) {
	t.Parallel()

	cases := map[string]struct {
		remaining int
		atMiss    time.Duration
		ctx       func(context.Context) context.Context
	}{
		"exhausted":      {remaining: 0, atMiss: 2 * time.Hour, ctx: func(ctx context.Context) context.Context { return ctx }},
		"at its reserve": {remaining: 1, ctx: dashboard.BackgroundForTest},
	}

	for name, tc := range cases {
		t.Run(name, func(t *testing.T) {
			t.Parallel()

			timers := newFakeTimers()
			var offset atomic.Int64
			offset.Store(int64(tc.atMiss))
			cache := &memSnapshotCache{}
			src := newHangingSource(dashboard.ForgeGitHub, 1)
			src.limit = &dashboard.RateLimit{Limit: 5000, Remaining: tc.remaining, ResetsAt: timers.Now().Add(time.Hour)}
			t.Cleanup(src.unblock)
			agg := dashboard.NewAggregator(
				[]dashboard.Source{src},
				dashboard.WithSnapshotCache(cache),
				dashboard.WithClock(func() time.Time { return timers.Now().Add(time.Duration(offset.Load())) }),
				dashboard.WithFetchDeadline(time.Minute, timers.After),
				dashboard.WithUserFetchDeadline(time.Minute),
			)
			agg.Refresh(t.Context())
			<-src.served
			before := storedRead(t, cache)
			require.False(t, before.IsZero())
			missOnce(t, agg, src, timers)

			offset.Store(0)
			agg.Refresh(tc.ctx(t.Context()))
			require.True(t, health(agg.Get(), dashboard.ForgeGitHub).Reachable, "the held rows stay")

			assert.True(t, storedRead(t, cache).Equal(before))
		})
	}
}

// partialSource reads one repo and cannot read another.
type partialSource struct{ partial atomic.Bool }

func (s *partialSource) Forge() dashboard.Forge { return dashboard.ForgeGitHub }

func (s *partialSource) Fetch(context.Context) dashboard.Result {
	res := dashboard.Result{
		Health:       dashboard.ForgeHealth{Forge: dashboard.ForgeGitHub, Reachable: true},
		PullRequests: []dashboard.PullRequest{{Forge: dashboard.ForgeGitHub, Repo: "o/r", Number: 1}},
		Repos:        []dashboard.Repo{{Forge: dashboard.ForgeGitHub, FullName: "o/r"}},
	}
	if s.partial.Load() {
		res.FailedRepos = []dashboard.FailedRepo{{FullName: "o/other", PullRequests: true}}
	}

	return res
}

// The stored time is the last read of everything the forge holds: a pass that
// could not read a repo is not that.
func TestAggregator_APartialReadLeavesTheStoredReadTime(t *testing.T) {
	t.Parallel()

	cache := &memSnapshotCache{}
	src := &partialSource{}
	agg := dashboard.NewAggregator([]dashboard.Source{src}, dashboard.WithSnapshotCache(cache))
	agg.Refresh(t.Context())
	before := storedRead(t, cache)
	require.False(t, before.IsZero())

	src.partial.Store(true)
	agg.Refresh(t.Context())

	assert.True(t, storedRead(t, cache).Equal(before))
}
