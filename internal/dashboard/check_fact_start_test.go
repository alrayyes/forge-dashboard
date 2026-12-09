package dashboard_test

import (
	"testing"
	"time"

	"github.com/alrayyes/forge-dashboard/internal/dashboard"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

func TestCheckLedger_AStartFillsItsRunsFactsInEitherOrder(t *testing.T) {
	t.Parallel()

	queued := checkFact(nil)
	done := checkFact(func(f *dashboard.CheckFact) { f.Status, f.Conclusion = dashboard.CheckStatusCompleted, "success" })

	first, last, between := newLedger(t), newLedger(t), newLedger(t)
	first.start(runStart(nil), t0)
	first.fill([]dashboard.CheckFact{queued, done}, t0)
	last.fill([]dashboard.CheckFact{queued, done}, t0)
	last.start(runStart(nil), t0)
	between.record(done, t0)
	between.start(runStart(nil), t0)
	between.record(queued, t0)
	between.start(runStart(nil), t0)

	want := done
	want.Event = "pull_request"
	for _, l := range []*ledger{first, last, between} {
		assert.Equal(t, []dashboard.CheckFact{want}, l.facts())
	}
}

func TestCheckLedger_AStartFillsOnlyItsOwnRun(t *testing.T) {
	t.Parallel()

	for name, other := range map[string]func(*dashboard.CheckFact){
		"another forge": func(f *dashboard.CheckFact) { f.Forge = dashboard.ForgeForgejo },
		"another repo":  func(f *dashboard.CheckFact) { f.Repo = "o/s" },
		"another run":   func(f *dashboard.CheckFact) { f.RunID = 10 },
	} {
		l := newLedger(t, "abc1234")
		l.record(checkFact(other), t0)
		l.start(runStart(nil), t0)
		l.record(checkFact(func(f *dashboard.CheckFact) { other(f); f.Name = "lint" }), t0)

		for _, f := range l.facts() {
			assert.Empty(t, f.Event, name)
		}
	}
}

func TestCheckLedger_AStartKeepsArrivalAndWhatWasCounted(t *testing.T) {
	t.Parallel()

	l := newLedger(t, "abc1234")
	running := checkFact(func(f *dashboard.CheckFact) { f.Status = dashboard.CheckStatusInProgress })
	began := t0.Add(time.Minute)
	l.record(running, t0)
	l.compare(running.Commit, []dashboard.Check{read(nil)}, began, began)
	l.start(runStart(nil), t0.Add(2*time.Minute))
	l.record(running, t0.Add(3*time.Minute))
	l.compare(running.Commit, []dashboard.Check{read(nil)}, t0.Add(4*time.Minute), t0.Add(4*time.Minute))

	assert.Equal(t, 1, l.counts(dashboard.ForgeGitHub).Agreed, "the filled fact is the same piece of evidence")
	assert.Equal(t, []time.Time{t0}, l.agg.CheckFactArrivalsForTest(), "it arrived when it did, not when its run was named")
}

// A start can be forgotten while a fact filled from it stays. A check delivered
// again then is still that fact.
func TestCheckLedger_ARepeatAfterItsStartIsForgottenIsTheSameFact(t *testing.T) {
	t.Parallel()

	l := newLedger(t, "abc1234")
	running := checkFact(func(f *dashboard.CheckFact) { f.Status = dashboard.CheckStatusInProgress })
	count := func(at time.Time) {
		l.compare(running.Commit, []dashboard.Check{read(nil)}, at, at)
	}
	l.start(runStart(nil), t0)
	l.record(running, t0)
	l.agg.ForgetRunStartsForTest()
	l.record(running, t0.Add(time.Minute))
	count(t0.Add(2 * time.Minute))
	count(t0.Add(3 * time.Minute))

	require.Len(t, l.facts(), 1)
	assert.Equal(t, 1, l.counts(dashboard.ForgeGitHub).Agreed)

	again := checkFact(func(f *dashboard.CheckFact) { f.Attempt = 2 })
	l.record(again, t0.Add(4*time.Minute))
	again.Event = "pull_request"
	assert.Equal(t, []dashboard.CheckFact{again}, l.facts(), "a later attempt still replaces it")
}

func TestCheckLedger_ForgetsStartsByAgeAndCount(t *testing.T) {
	t.Parallel()

	l := newLedger(t, "abc1234")
	l.start(runStart(nil), t0)
	l.record(checkFact(nil), t0.Add(dashboard.HeldFactLifeForTest))
	assert.Empty(t, l.facts()[0].Event, "a start a day old says nothing")
	assert.Zero(t, l.agg.RunStartCountForTest())

	many := newLedger(t, "abc1234")
	for i := range dashboard.MaxCheckFactsForTest + 10 {
		many.start(runStart(func(s *dashboard.RunStart) { s.RunID = int64(i + 1) }), t0.Add(time.Duration(i)*time.Second))
	}
	assert.Equal(t, dashboard.MaxCheckFactsForTest, many.agg.RunStartCountForTest())
	assert.False(t, many.agg.RunStartHeldForTest(dashboard.ForgeGitHub, "o/r", 10), "the oldest go first")
	assert.True(t, many.agg.RunStartHeldForTest(dashboard.ForgeGitHub, "o/r", 11))
}

func TestCheckLedger_AStartDropsTheStartsADayOld(t *testing.T) {
	t.Parallel()

	l := newLedger(t, "abc1234")
	l.start(runStart(nil), t0)
	l.start(runStart(func(s *dashboard.RunStart) { s.RunID = 10 }), t0.Add(dashboard.HeldFactLifeForTest))

	assert.Equal(t, 1, l.agg.RunStartCountForTest())
}
