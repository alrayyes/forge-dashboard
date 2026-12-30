package dashboard_test

import (
	"testing"
	"time"

	"github.com/alrayyes/forge-dashboard/internal/dashboard"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

// A job's page address doesn't always name an attempt, so a rerun is told by
// its new job id (#9242).

// finishedJob is a completed job whose delivery named no attempt.
func finishedJob() dashboard.CheckFact {
	return checkFact(func(f *dashboard.CheckFact) {
		f.Attempt, f.JobID = 0, 100
		f.Status, f.Conclusion = dashboard.CheckStatusCompleted, "failure"
	})
}

func queuedRerunRead() dashboard.Check {
	return read(func(c *dashboard.Check) {
		c.RunAttempt, c.JobID, c.Status = 2, 101, dashboard.CheckStatusQueued
	})
}

func TestCheckLedger_QueuedRerunReadIsNotADifference(t *testing.T) {
	t.Parallel()
	began := t0.Add(time.Minute)

	for name, delivered := range map[string]bool{"with its delivery": true, "without its delivery": false} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()
			l := newLedger(t, "abc1234")
			l.record(finishedJob(), t0)
			if delivered {
				l.record(checkFact(func(f *dashboard.CheckFact) { f.Attempt, f.JobID = 0, 101 }), t0)
			}

			l.compare("abc1234", []dashboard.Check{queuedRerunRead()}, began, began)

			assert.Zero(t, l.counts(dashboard.ForgeGitHub).Differed)
		})
	}
}

func TestCheckLedger_QueuedRerunDeliveryReplacesTheFinishedJob(t *testing.T) {
	t.Parallel()

	l := newLedger(t, "abc1234")
	l.record(finishedJob(), t0)
	l.record(checkFact(func(f *dashboard.CheckFact) { f.Attempt, f.JobID = 0, 101 }), t0)

	got := l.facts()
	require.Len(t, got, 1)
	assert.Equal(t, int64(101), got[0].JobID)
	assert.Equal(t, dashboard.CheckStatusQueued, got[0].Status)
}

func TestCheckLedger_UnnamedAttemptOfOneJobIsTheSameAttempt(t *testing.T) {
	t.Parallel()
	began := t0.Add(time.Minute)

	l := newLedger(t, "abc1234")
	got := l.compareOne(finishedJob(), read(func(c *dashboard.Check) { c.JobID = 100 }), began)

	require.Len(t, got, 1)
	assert.True(t, got[0].SameVersion)
	assert.Equal(t, 1, l.counts(dashboard.ForgeGitHub).Differed)
}

func TestCheckLedger_CountsADifferenceOncePerFact(t *testing.T) {
	t.Parallel()
	began := t0.Add(time.Minute)

	l := newLedger(t, "abc1234")
	l.record(finishedJob(), t0)
	reads := []dashboard.Check{read(func(c *dashboard.Check) { c.JobID = 100 })}
	l.compare("abc1234", reads, began, began)
	l.compare("abc1234", reads, began, began)

	assert.Equal(t, 1, l.counts(dashboard.ForgeGitHub).Differed)
}

func TestCheckLedger_AReadOfAnotherJobIsNotAnAgreement(t *testing.T) {
	t.Parallel()
	began := t0.Add(time.Minute)

	l := newLedger(t, "abc1234")
	l.record(finishedJob(), t0)
	l.compare("abc1234", []dashboard.Check{read(func(c *dashboard.Check) {
		c.JobID, c.Status, c.Conclusion = 99, dashboard.CheckStatusCompleted, "failure"
	})}, began, began)

	assert.Zero(t, l.counts(dashboard.ForgeGitHub).Agreed)
}

func TestCheckLedger_ALaterJobWinsWhenOnlyOneSideNamesTheAttempt(t *testing.T) {
	t.Parallel()

	named := checkFact(func(f *dashboard.CheckFact) {
		f.Attempt, f.JobID = 1, 100
		f.Status, f.Conclusion = dashboard.CheckStatusCompleted, "failure"
	})
	rerun := checkFact(func(f *dashboard.CheckFact) { f.Attempt, f.JobID = 0, 101 })
	for name, facts := range map[string][]dashboard.CheckFact{
		"the rerun arrives last":  {named, rerun},
		"the rerun arrives first": {rerun, named},
	} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()

			got := newLedger(t, "abc1234").fill(facts, t0)

			require.Len(t, got, 1)
			assert.Equal(t, int64(101), got[0].JobID)
		})
	}
}
