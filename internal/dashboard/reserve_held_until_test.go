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

	require.Len(t, agg.Get().Forges, 1)
	require.NotNil(t, agg.Get().Forges[0].RefreshHeldUntil)
	assert.True(t, src.resets.Equal(*agg.Get().Forges[0].RefreshHeldUntil))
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

	require.Len(t, agg.Get().Forges, 1)
	assert.Nil(t, agg.Get().Forges[0].RefreshHeldUntil)
}
