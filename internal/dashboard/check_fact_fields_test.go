package dashboard_test

import (
	"testing"
	"time"

	"github.com/alrayyes/forge-dashboard/internal/dashboard"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

func compareField(t *testing.T, fact dashboard.CheckFact, c dashboard.Check) []dashboard.CheckDisagreement {
	t.Helper()
	l := newLedger(t, "abc1234")
	l.record(fact, t0)
	began := t0.Add(time.Minute)

	return l.compare(fact.Commit, []dashboard.Check{c}, began, began)
}

func TestCheckLedger_ComparesTheNewFieldsWithARead(t *testing.T) {
	t.Parallel()
	at := t0.Add(-time.Hour)

	cases := map[string]struct {
		fact  func(*dashboard.CheckFact)
		read  func(*dashboard.Check)
		field string
	}{
		"url":         {func(f *dashboard.CheckFact) { f.URL = "https://x/1" }, func(c *dashboard.Check) { c.URL = "https://x/2" }, "url"},
		"job id":      {func(f *dashboard.CheckFact) { f.JobID = 1 }, func(c *dashboard.Check) { c.JobID = 2 }, "jobId"},
		"started at":  {func(f *dashboard.CheckFact) { f.StartedAt = new(at) }, func(c *dashboard.Check) { c.StartedAt = new(at.Add(time.Second)) }, "startedAt"},
		"finished at": {func(f *dashboard.CheckFact) { f.CompletedAt = new(at) }, func(c *dashboard.Check) { c.CompletedAt = new(at.Add(time.Second)) }, "completedAt"},
		"workflow":    {func(f *dashboard.CheckFact) { f.Workflow = "CI" }, func(c *dashboard.Check) { c.Workflow = "Lint" }, "workflow"},
		"run name":    {func(f *dashboard.CheckFact) { f.RunName = "CI" }, func(c *dashboard.Check) { c.RunName = "Lint" }, "runName"},
		"run number":  {func(f *dashboard.CheckFact) { f.RunNumber = 1 }, func(c *dashboard.Check) { c.RunNumber = 2 }, "runNumber"},
	}
	for name, tc := range cases {
		t.Run(name, func(t *testing.T) {
			t.Parallel()
			got := compareField(t, checkFact(func(f *dashboard.CheckFact) { f.Status = dashboard.CheckStatusInProgress; tc.fact(f) }), read(tc.read))

			require.Len(t, got, 1)
			assert.Equal(t, tc.field, got[0].Field)
		})
	}
}

func TestCheckLedger_AFieldOneSideDidNotSayIsNoDisagreement(t *testing.T) {
	t.Parallel()

	t.Run("a read with none of them", func(t *testing.T) {
		t.Parallel()
		fact := checkFact(func(f *dashboard.CheckFact) {
			f.Status, f.URL, f.JobID, f.Workflow, f.StartedAt = dashboard.CheckStatusInProgress, "https://x/1", 1, "CI", new(t0)
		})

		assert.Empty(t, compareField(t, fact, read(nil)))
	})
	t.Run("a fact with none of them", func(t *testing.T) {
		t.Parallel()
		fact := checkFact(func(f *dashboard.CheckFact) { f.Status = dashboard.CheckStatusInProgress })

		assert.Empty(t, compareField(t, fact, read(func(c *dashboard.Check) { c.URL, c.JobID, c.StartedAt = "https://x/1", 1, new(t0) })))
	})
}

func TestCheckLedger_TheSameTimeInAnotherZoneIsNoDisagreement(t *testing.T) {
	t.Parallel()
	zone := time.FixedZone("x", 3600)
	fact := checkFact(func(f *dashboard.CheckFact) { f.Status, f.StartedAt = dashboard.CheckStatusInProgress, new(t0) })

	assert.Empty(t, compareField(t, fact, read(func(c *dashboard.Check) { c.StartedAt = new(t0.In(zone)) })))
}

func TestCheckLedger_ANewFieldDifferenceCountsAgainstTrust(t *testing.T) {
	t.Parallel()
	l := newLedger(t, "abc1234")
	fact := checkFact(func(f *dashboard.CheckFact) { f.Status, f.JobID = dashboard.CheckStatusInProgress, 1 })
	l.record(fact, t0)
	began := t0.Add(time.Minute)
	l.compare(fact.Commit, []dashboard.Check{read(func(c *dashboard.Check) { c.JobID = 2 })}, began, began)

	assert.Equal(t, 1, l.counts(fact.Forge).Differed)
}

func TestCheckLedger_AStartFillsTheRunsFactsWithItsWords(t *testing.T) {
	t.Parallel()
	l := newLedger(t, "abc1234")
	l.record(checkFact(nil), t0)
	l.start(runStart(func(s *dashboard.RunStart) { s.Workflow, s.RunName, s.RunNumber = "CI", "CI run", 42 }), t0)
	got := l.facts()
	require.Len(t, got, 1)

	t.Run("workflow", func(t *testing.T) {
		t.Parallel()
		assert.Equal(t, "CI", got[0].Workflow)
	})
	t.Run("run name", func(t *testing.T) {
		t.Parallel()
		assert.Equal(t, "CI run", got[0].RunName)
	})
	t.Run("run number", func(t *testing.T) {
		t.Parallel()
		assert.EqualValues(t, 42, got[0].RunNumber)
	})
}

func TestCheckLedger_ALaterStartThatSaysNoNameKeepsWhatTheRunSaid(t *testing.T) {
	t.Parallel()
	l := newLedger(t, "abc1234")
	l.record(checkFact(nil), t0)
	l.start(runStart(func(s *dashboard.RunStart) { s.RunName, s.RunNumber = "CI run", 42 }), t0)
	l.start(runStart(nil), t0)
	got := l.facts()
	require.Len(t, got, 1)

	t.Run("run name", func(t *testing.T) {
		t.Parallel()
		assert.Equal(t, "CI run", got[0].RunName)
	})
	t.Run("run number", func(t *testing.T) {
		t.Parallel()
		assert.EqualValues(t, 42, got[0].RunNumber)
	})
}

func TestCheckLedger_ARerunIsNotComparedOnWhatBelongsToOneAttempt(t *testing.T) {
	t.Parallel()
	done := func(attempt int64) dashboard.CheckFact {
		return checkFact(func(f *dashboard.CheckFact) {
			f.Attempt, f.Status, f.Conclusion, f.URL, f.JobID = attempt, dashboard.CheckStatusCompleted, "success", "https://x/1", 1
			f.StartedAt, f.CompletedAt = new(t0), new(t0.Add(time.Minute))
		})
	}
	rerun := read(func(c *dashboard.Check) {
		c.RunAttempt, c.Status, c.Conclusion, c.URL, c.JobID = 2, dashboard.CheckStatusCompleted, "success", "https://x/2", 2
		c.StartedAt, c.CompletedAt = new(t0.Add(time.Hour)), new(t0.Add(2*time.Hour))
	})

	t.Run("two deliveries of one attempt and a read of the next give no disagreement", func(t *testing.T) {
		t.Parallel()
		l := newLedger(t, "abc1234")
		l.record(done(1), t0)
		l.record(done(1), t0)
		began := t0.Add(time.Minute)

		assert.Empty(t, l.compare("abc1234", []dashboard.Check{rerun}, began, began))
	})
	t.Run("a fact that names no attempt is not compared on them", func(t *testing.T) {
		t.Parallel()

		assert.Empty(t, compareField(t, done(0), rerun))
	})
	t.Run("the same attempt is compared", func(t *testing.T) {
		t.Parallel()
		same := read(func(c *dashboard.Check) {
			c.RunAttempt, c.Status, c.Conclusion, c.URL = 1, dashboard.CheckStatusCompleted, "success", "https://x/2"
		})

		got := compareField(t, done(1), same)
		require.Len(t, got, 1)
		assert.True(t, got[0].SameVersion)
	})
}

func TestCheckLedger_ANewFieldDifferenceStopsTheAgreementBeingCounted(t *testing.T) {
	t.Parallel()
	l := newLedger(t, "abc1234")
	fact := checkFact(func(f *dashboard.CheckFact) { f.Status, f.JobID = dashboard.CheckStatusInProgress, 1 })
	l.record(fact, t0)
	began := t0.Add(time.Minute)
	l.compare(fact.Commit, []dashboard.Check{read(func(c *dashboard.Check) { c.JobID = 2 })}, began, began)

	assert.Zero(t, l.counts(fact.Forge).Agreed)
}

func TestCheckLedger_ADifferenceOfAnotherAttemptCountsAgainstNoTrust(t *testing.T) {
	t.Parallel()
	l := newLedger(t, "abc1234")
	fact := checkFact(func(f *dashboard.CheckFact) { f.Status, f.Workflow = dashboard.CheckStatusInProgress, "CI" })
	l.record(fact, t0)
	began := t0.Add(time.Minute)
	got := l.compare(fact.Commit,
		[]dashboard.Check{read(func(c *dashboard.Check) { c.RunAttempt, c.Workflow = 2, "Lint" })}, began, began)
	require.Len(t, got, 1)

	t.Run("it is recorded as another version", func(t *testing.T) {
		t.Parallel()
		assert.False(t, got[0].SameVersion)
	})
	t.Run("it is not counted as a difference", func(t *testing.T) {
		t.Parallel()
		assert.Zero(t, l.counts(fact.Forge).Differed)
	})
}

func TestCheckLedger_AFactRecordedAfterAnEmptyLaterStartKeepsWhatTheRunSaid(t *testing.T) {
	t.Parallel()
	l := newLedger(t, "abc1234")
	l.start(runStart(func(s *dashboard.RunStart) { s.RunName, s.RunNumber = "CI run", 42 }), t0)
	l.start(runStart(nil), t0)
	l.record(checkFact(nil), t0)
	got := l.facts()
	require.Len(t, got, 1)

	t.Run("run name", func(t *testing.T) {
		t.Parallel()
		assert.Equal(t, "CI run", got[0].RunName)
	})
	t.Run("run number", func(t *testing.T) {
		t.Parallel()
		assert.EqualValues(t, 42, got[0].RunNumber)
	})
}

func TestCheckLedger_AFactRecordedAfterTheStartGetsTheRunsWords(t *testing.T) {
	t.Parallel()
	l := newLedger(t, "abc1234")
	l.start(runStart(func(s *dashboard.RunStart) { s.RunName, s.RunNumber = "CI run", 42 }), t0)
	l.record(checkFact(nil), t0)

	got := l.facts()
	require.Len(t, got, 1)
	assert.EqualValues(t, 42, got[0].RunNumber)
}
