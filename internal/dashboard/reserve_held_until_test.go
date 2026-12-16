package dashboard_test

import (
	"testing"
	"time"

	"github.com/alrayyes/forge-dashboard/internal/dashboard"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

// A scheduled refresh held at the reserve says until when: the reset of the
// budget holding it (#6350).
func TestReserve_ScheduledRefresh_HeldAtTheReserve_SaysUntilWhen(t *testing.T) {
	t.Parallel()

	src := &liveBudgetSource{budgetSource: newBudgetSource(graphQL, 5000)}
	timer := newFakeRunTimer()
	agg := dashboard.NewAggregator([]dashboard.Source{src}, timer.option())
	timer.start(t, agg, time.Hour)
	src.report(&dashboard.RateLimit{Limit: 5000, Remaining: reserved, ResetsAt: src.resets})

	timer.tick(t)

	snap := agg.Get()
	require.Len(t, snap.Forges, 1)
	require.NotNil(t, snap.Forges[0].RefreshHeldUntil)
	assert.True(t, src.resets.Equal(*snap.Forges[0].RefreshHeldUntil))
}

// Above the reserve nothing is held, so there is no time to give.
func TestReserve_ScheduledRefresh_AboveTheReserve_SaysNothingHeld(t *testing.T) {
	t.Parallel()

	src := &liveBudgetSource{budgetSource: newBudgetSource(graphQL, 5000)}
	timer := newFakeRunTimer()
	agg := dashboard.NewAggregator([]dashboard.Source{src}, timer.option())
	timer.start(t, agg, time.Hour)
	src.report(&dashboard.RateLimit{Limit: 5000, Remaining: reserved + 1000, ResetsAt: src.resets})

	timer.tick(t)

	snap := agg.Get()
	require.Len(t, snap.Forges, 1)
	assert.Nil(t, snap.Forges[0].RefreshHeldUntil)
}

// heldAtTheReserve is an aggregator whose first scheduled pass was held at the
// reserve, with the time it says it is held until already on the snapshot.
func heldAtTheReserve(t *testing.T) (*dashboard.Aggregator, *liveBudgetSource, *fakeRunTimer) {
	t.Helper()

	src := &liveBudgetSource{budgetSource: newBudgetSource(graphQL, 5000)}
	timer := newFakeRunTimer()
	agg := dashboard.NewAggregator([]dashboard.Source{src}, timer.option())
	timer.start(t, agg, time.Hour)
	src.report(&dashboard.RateLimit{Limit: 5000, Remaining: reserved, ResetsAt: src.resets})
	timer.tick(t)
	require.NotNil(t, agg.Get().Forges[0].RefreshHeldUntil, "the first pass is held")

	return agg, src, timer
}

// Held, then spent: the pass that skips the spent budget carries the health
// over, and the hold it says is not the one in force (#6350).
func TestReserve_HeldThenSpent_ScheduledPassDropsTheHeldUntil(t *testing.T) {
	t.Parallel()

	agg, src, timer := heldAtTheReserve(t)
	src.report(&dashboard.RateLimit{Limit: 5000, Remaining: 0, ResetsAt: src.resets})
	timer.tick(t) // held again, now showing the spent budget
	timer.tick(t) // skipped as spent, carrying the earlier health

	snap := agg.Get()
	require.Len(t, snap.Forges, 1)
	require.NotNil(t, snap.Forges[0].RateLimitGraphQL)
	require.Zero(t, snap.Forges[0].RateLimitGraphQL.Remaining)
	assert.Nil(t, snap.Forges[0].RefreshHeldUntil)
}

// A refresh the user asked for reads the forge, so nothing is held after it.
func TestReserve_HeldThenUserRefresh_DropsTheHeldUntil(t *testing.T) {
	t.Parallel()

	agg, _, _ := heldAtTheReserve(t)

	agg.Refresh(t.Context())

	assert.Nil(t, agg.Get().Forges[0].RefreshHeldUntil)
}

// A scheduled pass that reads the forge once the budget is back above the
// reserve drops it too.
func TestReserve_HeldThenScheduledRead_DropsTheHeldUntil(t *testing.T) {
	t.Parallel()

	agg, src, timer := heldAtTheReserve(t)
	src.report(&dashboard.RateLimit{Limit: 5000, Remaining: 5000, ResetsAt: src.resets})

	timer.tick(t)

	assert.Equal(t, 2, src.fetchCallCount(), "the pass read the forge")
	assert.Nil(t, agg.Get().Forges[0].RefreshHeldUntil)
}
