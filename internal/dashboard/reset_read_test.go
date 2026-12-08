package dashboard_test

import (
	"testing"
	"time"

	"github.com/alrayyes/forge-dashboard/internal/dashboard"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

const (
	resetInterval = 20 * time.Minute
	resetIn       = 5 * time.Minute
	afterReset    = resetIn + 30*time.Second
)

// budgetResult is a GitHub answer with remaining points of 5000 until resetsAt.
func budgetResult(remaining int, resetsAt time.Time) dashboard.Result {
	return dashboard.Result{Health: dashboard.ForgeHealth{
		Forge:            dashboard.ForgeGitHub,
		Reachable:        true,
		RateLimitGraphQL: &dashboard.RateLimit{Limit: 5000, Remaining: remaining, ResetsAt: resetsAt},
	}}
}

// refusedResult is a GitHub read refused for a budget spent until resetsAt.
func refusedResult(resetsAt time.Time) dashboard.Result {
	res := budgetResult(0, resetsAt)
	res.Health.Reachable = false
	res.Health.ErrorKind = dashboard.ForgeErrorRateLimited

	return res
}

type resetFixture struct {
	clock *fakeClock
	timer *fakeRunTimer
	src   *fakeSource
}

func newResetFixture() *resetFixture {
	return &resetFixture{clock: &fakeClock{t: time.Now()}, timer: newFakeRunTimer(), src: &fakeSource{}}
}

func (f *resetFixture) aggregator(opts ...dashboard.AggregatorOption) *dashboard.Aggregator {
	opts = append(opts, f.timer.option(), dashboard.WithClock(f.clock.now))

	return dashboard.NewAggregator([]dashboard.Source{f.src}, opts...)
}

func TestAggregator_Run_ReadsAHeldForgeJustAfterItsReset(t *testing.T) {
	t.Parallel()

	for name, remaining := range map[string]int{"spent": 0, "at the reserve": 400} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()

			f := newResetFixture()
			f.src.result = budgetResult(remaining, f.clock.now().Add(resetIn))

			assert.Equal(t, afterReset, f.timer.start(t, f.aggregator(), resetInterval))
		})
	}
}

func TestAggregator_Run_ARefusedForgeRecoversAtTheEarlyRead(t *testing.T) {
	t.Parallel()

	f := newResetFixture()
	f.src.result = refusedResult(f.clock.now().Add(resetIn))
	agg := f.aggregator()
	require.Equal(t, afterReset, f.timer.start(t, agg, resetInterval))

	f.src.result = budgetResult(5000, f.clock.now().Add(time.Hour))
	f.clock.advance(afterReset)

	assert.Equal(t, resetInterval, f.timer.tick(t), "the schedule is back to the interval")
	forge := health(agg.Get(), dashboard.ForgeGitHub)
	assert.True(t, forge.Reachable)
	assert.Empty(t, forge.ErrorKind)
}

// budgetedSource is a fakeSource that also says what it last heard of its
// budget, as the GitHub client does.
type budgetedSource struct {
	*fakeSource

	latest *dashboard.RateLimit
}

func (s *budgetedSource) LatestBudgets(_, _ string) (graphQL, rest *dashboard.RateLimit) {
	return s.latest, nil
}

func TestAggregator_Run_TheEarlyReadLeavesAForgeStillAtItsReserveAlone(t *testing.T) {
	t.Parallel()

	f := newResetFixture()
	f.src.result = budgetResult(0, f.clock.now().Add(resetIn))
	src := &budgetedSource{fakeSource: f.src}
	agg := dashboard.NewAggregator([]dashboard.Source{src}, f.timer.option(), dashboard.WithClock(f.clock.now))
	f.timer.start(t, agg, resetInterval)

	f.clock.advance(afterReset)
	src.latest = &dashboard.RateLimit{Limit: 5000, Remaining: 100, ResetsAt: f.clock.now().Add(time.Hour)}
	f.timer.tick(t)

	assert.Equal(t, 1, f.src.callCount())
}

func TestAggregator_Run_WhileIdle_NoReadAtTheReset(t *testing.T) {
	t.Parallel()

	f := newResetFixture()
	f.src.result = budgetResult(0, f.clock.now().Add(resetIn))
	act := dashboard.NewActivity(time.Minute, f.clock.now)
	f.timer.start(t, f.aggregator(dashboard.WithActivity(act)), resetInterval)

	f.clock.advance(afterReset)
	require.True(t, act.Idle())
	f.timer.tick(t)

	assert.Equal(t, 1, f.src.callCount())
}

func TestAggregator_Run_TheEarlyReadReadsTheOtherForgeNoLessOften(t *testing.T) {
	t.Parallel()

	f := newResetFixture()
	f.src.result = budgetResult(0, f.clock.now().Add(resetIn))
	other := &fakeSource{result: dashboard.Result{Health: dashboard.ForgeHealth{Forge: dashboard.ForgeForgejo, Reachable: true}}}
	agg := dashboard.NewAggregator([]dashboard.Source{f.src, other}, f.timer.option(), dashboard.WithClock(f.clock.now))
	require.Equal(t, afterReset, f.timer.start(t, agg, resetInterval))

	f.src.result = budgetResult(5000, f.clock.now().Add(time.Hour))
	f.clock.advance(afterReset)

	assert.Equal(t, resetInterval, f.timer.tick(t))
	assert.Equal(t, 2, other.callCount())
}

// A read from outside the schedule, such as Refresh now, can be the first to
// meet the limit. The wait already running is cut to the reset.
func TestAggregator_Run_AReadOutsideTheScheduleBringsTheNextOneForward(t *testing.T) {
	t.Parallel()

	f := newResetFixture()
	f.src.result = budgetResult(5000, f.clock.now().Add(time.Hour))
	agg := f.aggregator()
	require.Equal(t, resetInterval, f.timer.start(t, agg, resetInterval))

	f.src.result = refusedResult(f.clock.now().Add(resetIn))
	agg.Refresh(t.Context())

	assert.Equal(t, afterReset, nextDelay(t, f.timer))
}
