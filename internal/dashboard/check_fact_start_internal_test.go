package dashboard

import (
	"testing"
	"time"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

func runStart(mod func(*RunStart)) RunStart {
	s := RunStart{Forge: ForgeGitHub, Repo: "o/r", RunID: 9, Event: "pull_request"}
	if mod != nil {
		mod(&s)
	}

	return s
}

func TestCheckLedger_AStartFillsItsRunsFactsInEitherOrder(t *testing.T) {
	t.Parallel()

	queued := checkFact(nil)
	done := checkFact(func(f *CheckFact) { f.Status, f.Conclusion = CheckStatusCompleted, "success" })

	var first, last, between checkLedger
	first.start(runStart(nil), t0)
	first.fill([]CheckFact{queued, done}, t0)
	last.fill([]CheckFact{queued, done}, t0)
	last.start(runStart(nil), t0)
	between.record(done, t0)
	between.start(runStart(nil), t0)
	between.record(queued, t0)
	between.start(runStart(nil), t0)

	want := done
	want.Event = "pull_request"
	for _, l := range []*checkLedger{&first, &last, &between} {
		assert.Equal(t, []CheckFact{want}, l.facts())
	}
}

func TestCheckLedger_AStartFillsOnlyItsOwnRun(t *testing.T) {
	t.Parallel()

	for name, other := range map[string]func(*CheckFact){
		"another forge": func(f *CheckFact) { f.Forge = ForgeForgejo },
		"another repo":  func(f *CheckFact) { f.Repo = "o/s" },
		"another run":   func(f *CheckFact) { f.RunID = 10 },
	} {
		var l checkLedger
		l.record(checkFact(other), t0)
		l.start(runStart(nil), t0)
		l.record(checkFact(func(f *CheckFact) { other(f); f.Name = "lint" }), t0)

		for _, f := range l.facts() {
			assert.Empty(t, f.Event, name)
		}
	}
}

func TestCheckLedger_AStartKeepsArrivalAndWhatWasCounted(t *testing.T) {
	t.Parallel()

	var l checkLedger
	running := checkFact(func(f *CheckFact) { f.Status = CheckStatusInProgress })
	began := t0.Add(time.Minute)
	l.record(running, t0)
	l.compare(running.Forge, running.Repo, running.Commit, []Check{read(nil)}, began, began)
	l.start(runStart(nil), t0.Add(2*time.Minute))
	l.record(running, t0.Add(3*time.Minute))
	l.compare(running.Forge, running.Repo, running.Commit, []Check{read(nil)}, t0.Add(4*time.Minute), t0.Add(4*time.Minute))

	assert.Equal(t, 1, l.comparisons().count(ForgeGitHub, FactCheck).Agreed, "the filled fact is the same piece of evidence")
	require.Len(t, l.held, 1)
	for _, v := range l.held {
		assert.Equal(t, t0, v.at, "it arrived when it did, not when its run was named")
	}
}

// A start can be forgotten while a fact filled from it stays. A check delivered
// again then is still that fact.
func TestCheckLedger_ARepeatAfterItsStartIsForgottenIsTheSameFact(t *testing.T) {
	t.Parallel()

	var l checkLedger
	running := checkFact(func(f *CheckFact) { f.Status = CheckStatusInProgress })
	count := func(at time.Time) {
		l.compare(running.Forge, running.Repo, running.Commit, []Check{read(nil)}, at, at)
	}
	l.start(runStart(nil), t0)
	l.record(running, t0)
	clear(l.starts)
	l.record(running, t0.Add(time.Minute))
	count(t0.Add(2 * time.Minute))
	count(t0.Add(3 * time.Minute))

	require.Len(t, l.facts(), 1)
	assert.Equal(t, 1, l.comparisons().count(ForgeGitHub, FactCheck).Agreed)

	again := checkFact(func(f *CheckFact) { f.Attempt = 2 })
	l.record(again, t0.Add(4*time.Minute))
	again.Event = "pull_request"
	assert.Equal(t, []CheckFact{again}, l.facts(), "a later attempt still replaces it")
}

func TestCheckLedger_ForgetsStartsByAgeAndCount(t *testing.T) {
	t.Parallel()

	var l checkLedger
	l.start(runStart(nil), t0)
	l.record(checkFact(nil), t0.Add(heldFactLife))
	assert.Empty(t, l.facts()[0].Event, "a start a day old says nothing")
	assert.Empty(t, l.starts)

	var many checkLedger
	for i := range maxCheckFacts + 10 {
		many.start(runStart(func(s *RunStart) { s.RunID = int64(i + 1) }), t0.Add(time.Duration(i)*time.Second))
	}
	assert.Len(t, many.starts, maxCheckFacts)
	assert.NotContains(t, many.starts, runKey{ForgeGitHub, "o/r", 10}, "the oldest go first")
	assert.Contains(t, many.starts, runKey{ForgeGitHub, "o/r", 11})
}

func TestCheckLedger_AStartDropsTheStartsADayOld(t *testing.T) {
	t.Parallel()

	var l checkLedger
	l.start(runStart(nil), t0)
	l.start(runStart(func(s *RunStart) { s.RunID = 10 }), t0.Add(heldFactLife))

	assert.Len(t, l.starts, 1)
}
