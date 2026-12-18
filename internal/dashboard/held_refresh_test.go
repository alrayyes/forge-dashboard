package dashboard_test

import (
	"context"
	"errors"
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

// GitHub gives each App installation its own budget, so two windows can be
// open at once.
func TestRefreshRepo_TwoHeldWindowsAreEachRecordedOnce(t *testing.T) {
	t.Parallel()
	f := newDebounceFixture(t)
	first := dashboard.RateLimit{Limit: 5000, Remaining: 3, ResetsAt: f.clock.Now().Add(time.Minute)}
	second := dashboard.RateLimit{Limit: 5000, Remaining: 4, ResetsAt: f.clock.Now().Add(2 * time.Minute)}
	src := &spentSource{fakeRepoRefresherSource: f.src, rest: first}
	rec := &heldRefreshes{}
	agg := dashboard.NewAggregator([]dashboard.Source{src},
		dashboard.WithClock(f.clock.Now), dashboard.WithDebounceTimer(f.clock.After), dashboard.WithHeldRefreshRecorder(rec))

	for _, rest := range []dashboard.RateLimit{first, second, first, second} {
		src.rest = rest
		agg.RefreshRepo(t.Context(), dashboard.ForgeGitHub, "alrayyes", "a", "alrayyes/a")
	}

	assert.Len(t, rec.all(), 2)
}

func TestRefreshRepo_AFailedWebhookReadIsRecordedOnceAnHour(t *testing.T) {
	t.Parallel()
	f := newDebounceFixture(t)
	src := &failingRepoSource{fakeRepoRefresherSource: f.src, err: errors.New("upstream")}
	rec := &heldRefreshes{}
	agg := dashboard.NewAggregator([]dashboard.Source{src},
		dashboard.WithClock(f.clock.Now), dashboard.WithHeldRefreshRecorder(rec))

	agg.RefreshRepo(t.Context(), dashboard.ForgeGitHub, "alrayyes", "a", "alrayyes/a")
	agg.RefreshRepo(t.Context(), dashboard.ForgeGitHub, "alrayyes", "a", "alrayyes/a")

	got := rec.all()
	require.Len(t, got, 1)
	assert.True(t, got[0].Failed)
	assert.Equal(t, "alrayyes/a", got[0].Repo)
}

type failingRepoSource struct {
	*fakeRepoRefresherSource

	err error
}

func (s failingRepoSource) FetchRepo(context.Context, string, string, string) ([]dashboard.PullRequest, []dashboard.Issue, error) {
	return nil, nil, s.err
}

// The same window is read from a header in UTC and from go-github in local time.
func TestRefreshRepo_OneWindowInTwoZonesIsRecordedOnce(t *testing.T) {
	t.Parallel()
	f := newDebounceFixture(t)
	resets := f.clock.Now().Add(time.Minute)
	src := &spentSource{fakeRepoRefresherSource: f.src}
	rec := &heldRefreshes{}
	agg := dashboard.NewAggregator([]dashboard.Source{src},
		dashboard.WithClock(f.clock.Now), dashboard.WithHeldRefreshRecorder(rec))

	for _, at := range []time.Time{resets.UTC(), resets.In(time.FixedZone("x", 3600))} {
		src.rest = dashboard.RateLimit{Limit: 5000, Remaining: 3, ResetsAt: at}
		agg.RefreshRepo(t.Context(), dashboard.ForgeGitHub, "alrayyes", "a", "alrayyes/a")
	}

	assert.Len(t, rec.all(), 1)
}

func TestRefreshRepo_ACancelledReadIsNotRecorded(t *testing.T) {
	t.Parallel()
	f := newDebounceFixture(t)
	src := &failingRepoSource{fakeRepoRefresherSource: f.src, err: context.Canceled}
	rec := &heldRefreshes{}
	agg := dashboard.NewAggregator([]dashboard.Source{src},
		dashboard.WithClock(f.clock.Now), dashboard.WithHeldRefreshRecorder(rec))

	agg.RefreshRepo(t.Context(), dashboard.ForgeGitHub, "alrayyes", "a", "alrayyes/a")

	assert.Empty(t, rec.all())
}

// The forge client flattens a cancellation into its own error text.
func TestRefreshRepo_AReadWhoseContextIsCancelledIsNotRecorded(t *testing.T) {
	t.Parallel()
	f := newDebounceFixture(t)
	ctx, cancel := context.WithCancel(t.Context())
	defer cancel()
	src := &cancellingRepoSource{fakeRepoRefresherSource: f.src, cancel: cancel}
	rec := &heldRefreshes{}
	agg := dashboard.NewAggregator([]dashboard.Source{src},
		dashboard.WithClock(f.clock.Now), dashboard.WithHeldRefreshRecorder(rec))

	agg.RefreshRepo(ctx, dashboard.ForgeGitHub, "alrayyes", "a", "alrayyes/a")

	assert.Empty(t, rec.all())
}

type cancellingRepoSource struct {
	*fakeRepoRefresherSource

	cancel context.CancelFunc
}

func (s cancellingRepoSource) FetchRepo(context.Context, string, string, string) ([]dashboard.PullRequest, []dashboard.Issue, error) {
	s.cancel()

	return nil, nil, errors.New("round trip: context canceled")
}
