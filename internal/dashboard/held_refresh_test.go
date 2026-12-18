package dashboard_test

import (
	"context"
	"sync"
	"testing"
	"time"

	"github.com/alrayyes/forge-dashboard/internal/dashboard"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

type spentSource struct {
	*fakeRepoRefresherSource

	rest dashboard.RateLimit
}

func (s *spentSource) LatestBudgets(string, string) (graphQL, rest *dashboard.RateLimit) {
	return nil, &s.rest
}

type heldRefreshes struct {
	mu   sync.Mutex
	held []dashboard.HeldRefresh
}

func (r *heldRefreshes) RecordHeldRefresh(_ context.Context, h dashboard.HeldRefresh) {
	r.mu.Lock()
	defer r.mu.Unlock()
	r.held = append(r.held, h)
}

func (r *heldRefreshes) all() []dashboard.HeldRefresh {
	r.mu.Lock()
	defer r.mu.Unlock()

	return append([]dashboard.HeldRefresh(nil), r.held...)
}

// A delivery the budget keeps off the board is said once per window, however
// many repositories it holds.
func TestRefreshRepoDebounced_AHeldRefreshIsRecordedOncePerWindow(t *testing.T) {
	t.Parallel()
	f := newDebounceFixture(t)
	resets := f.clock.Now().Add(time.Minute)
	src := &spentSource{fakeRepoRefresherSource: f.src, rest: dashboard.RateLimit{Limit: 5000, Remaining: 3, ResetsAt: resets}}
	rec := &heldRefreshes{}
	agg := dashboard.NewAggregator([]dashboard.Source{src},
		dashboard.WithClock(f.clock.Now), dashboard.WithDebounceTimer(f.clock.After), dashboard.WithHeldRefreshRecorder(rec))
	f.agg = agg

	f.event(t.Context(), "alrayyes/a")
	f.clock.Advance(2 * time.Second)
	f.event(t.Context(), "alrayyes/b")
	f.clock.Advance(2 * time.Second)
	require.True(t, agg.RefreshRepo(t.Context(), dashboard.ForgeGitHub, "alrayyes", "b", "alrayyes/b"))

	held := rec.all()
	require.Len(t, held, 1)
	assert.Equal(t, dashboard.ForgeGitHub, held[0].Forge)
	assert.Equal(t, "alrayyes/a", held[0].Repo)
	assert.Equal(t, resets, held[0].ResetsAt)
	assert.Equal(t, 3, held[0].Remaining)
	assert.Equal(t, 5000, held[0].Limit)
	assert.False(t, held[0].At.IsZero())
}

func TestService_SetHeldRefreshRecorder_ReachesTheAggregatorsItBuilds(t *testing.T) {
	t.Parallel()
	clock := newFakeTimers()
	repos := newFakeRepoRefresherSource()
	repos.setRepo("alrayyes/a", nil)
	src := &spentSource{fakeRepoRefresherSource: repos, rest: dashboard.RateLimit{Limit: 5000, Remaining: 3, ResetsAt: time.Now().Add(time.Hour)}}
	rec := &heldRefreshes{}
	m := dashboard.NewService(time.Hour)
	t.Cleanup(m.Stop)
	m.SetWebhookDebounceTimer(clock.After)
	m.SetHeldRefreshRecorder(rec)
	m.Ensure(t.Context(), []dashboard.Source{src})

	m.RefreshRepo(t.Context(), dashboard.ForgeGitHub, "alrayyes", "a", "alrayyes/a")

	assert.Len(t, rec.all(), 1)
}
