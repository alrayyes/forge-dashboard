package dashboard_test

import (
	"fmt"
	"testing"
	"time"

	"github.com/alrayyes/forge-dashboard/internal/dashboard"
	"github.com/stretchr/testify/assert"
)

const ledgerRepo = "alrayyes/a"

const ledgerCommit = "abc1234"

func ledgerFixture() (*dashboard.Aggregator, *time.Time) {
	now := time.Date(2026, 12, 9, 9, 0, 0, 0, time.UTC)
	agg := dashboard.NewAggregator([]dashboard.Source{newFakeRepoRefresherSource()},
		dashboard.WithClock(func() time.Time { return now }))

	return agg, &now
}

func ledgerRun(id int64, status dashboard.CheckStatus, conclusion dashboard.CheckConclusion) dashboard.RunFact {
	return dashboard.RunFact{
		Forge: dashboard.ForgeGitHub, Repo: ledgerRepo, Commit: ledgerCommit, RunID: id,
		Attempt: 1, Status: status, Conclusion: conclusion,
	}
}

func ledgerRuns(agg *dashboard.Aggregator) []dashboard.RunFact {
	return agg.Runs(dashboard.ForgeGitHub, ledgerRepo, ledgerCommit)
}

func ledgerComplete(agg *dashboard.Aggregator) bool {
	return agg.RunsKnownComplete(dashboard.ForgeGitHub, ledgerRepo, ledgerCommit)
}

func TestRunLedger_HoldsOneEntryPerRunID(t *testing.T) {
	t.Parallel()

	agg, _ := ledgerFixture()
	agg.RecordRun(ledgerRun(1, dashboard.CheckStatusQueued, ""))
	agg.RecordRun(ledgerRun(2, dashboard.CheckStatusInProgress, ""))
	agg.RecordRun(ledgerRun(1, dashboard.CheckStatusInProgress, ""))

	assert.Len(t, ledgerRuns(agg), 2)
}

func TestRunLedger_KeepsTheLatestStateOfARun(t *testing.T) {
	t.Parallel()

	agg, _ := ledgerFixture()
	agg.RecordRun(ledgerRun(1, dashboard.CheckStatusQueued, ""))
	agg.RecordRun(ledgerRun(1, dashboard.CheckStatusCompleted, dashboard.CheckConclusionSuccess))

	assert.Equal(t, dashboard.CheckStatusCompleted, ledgerRuns(agg)[0].Status)
}

func TestRunLedger_ADeliveryOutOfOrderDoesNotMoveARunBack(t *testing.T) {
	t.Parallel()

	agg, _ := ledgerFixture()
	agg.RecordRun(ledgerRun(1, dashboard.CheckStatusCompleted, dashboard.CheckConclusionSuccess))
	agg.RecordRun(ledgerRun(1, dashboard.CheckStatusInProgress, ""))

	assert.Equal(t, dashboard.CheckStatusCompleted, ledgerRuns(agg)[0].Status)
}

func TestRunLedger_ALaterAttemptReplacesTheEarlierOne(t *testing.T) {
	t.Parallel()

	agg, _ := ledgerFixture()
	agg.RecordRun(ledgerRun(1, dashboard.CheckStatusCompleted, dashboard.CheckConclusionFailure))
	rerun := ledgerRun(1, dashboard.CheckStatusQueued, "")
	rerun.Attempt = 2
	agg.RecordRun(rerun)

	assert.Equal(t, int64(2), ledgerRuns(agg)[0].Attempt)
}

func TestRunLedger_KeepsCommitsApart(t *testing.T) {
	t.Parallel()

	agg, _ := ledgerFixture()
	agg.RecordRun(ledgerRun(1, dashboard.CheckStatusQueued, ""))

	assert.Empty(t, agg.Runs(dashboard.ForgeGitHub, ledgerRepo, "def5678"))
}

func TestRunLedger_ACommitIsMatchedInAnyCase(t *testing.T) {
	t.Parallel()

	agg, _ := ledgerFixture()
	run := ledgerRun(1, dashboard.CheckStatusQueued, "")
	run.Commit = "ABC1234"
	agg.RecordRun(run)

	assert.Len(t, ledgerRuns(agg), 1)
}

func TestRunLedger_ZeroValueAggregatorHoldsNothing(t *testing.T) {
	t.Parallel()

	assert.Empty(t, ledgerRuns(dashboard.NewAggregator(nil)))
}

func TestRunLedger_ARunWithoutIDsIsNotKept(t *testing.T) {
	t.Parallel()

	agg, _ := ledgerFixture()
	agg.RecordRun(ledgerRun(0, dashboard.CheckStatusQueued, ""))

	assert.Empty(t, ledgerRuns(agg))
}

func TestRunsKnownComplete_IsNoForACommitNoRunIsHeldFor(t *testing.T) {
	t.Parallel()

	agg, _ := ledgerFixture()

	assert.False(t, ledgerComplete(agg))
}

func TestRunsKnownComplete_IsYesWhenEveryRunIsKnownAndNoneIsHeld(t *testing.T) {
	t.Parallel()

	agg, _ := ledgerFixture()
	agg.RecordRun(ledgerRun(1, dashboard.CheckStatusCompleted, dashboard.CheckConclusionSuccess))
	agg.RecordRun(ledgerRun(2, dashboard.CheckStatusInProgress, ""))

	assert.True(t, ledgerComplete(agg))
}

func TestRunsKnownComplete_IsNoWhileARunWaitsForApproval(t *testing.T) {
	t.Parallel()

	agg, _ := ledgerFixture()
	agg.RecordRun(ledgerRun(1, dashboard.CheckStatusCompleted, dashboard.CheckConclusionSuccess))
	agg.RecordRun(ledgerRun(2, dashboard.CheckStatusWaiting, ""))

	assert.False(t, ledgerComplete(agg))
}

func TestRunsKnownComplete_IsNoWhileARunIsHeldAsActionRequired(t *testing.T) {
	t.Parallel()

	agg, _ := ledgerFixture()
	agg.RecordRun(ledgerRun(1, dashboard.CheckStatusCompleted, "action_required"))

	assert.False(t, ledgerComplete(agg))
}

func TestRunsKnownComplete_IsYesOnceTheHeldRunIsApprovedAndStarts(t *testing.T) {
	t.Parallel()

	agg, _ := ledgerFixture()
	agg.RecordRun(ledgerRun(1, dashboard.CheckStatusCompleted, "action_required"))
	agg.RecordRun(ledgerRun(1, dashboard.CheckStatusInProgress, ""))

	assert.True(t, ledgerComplete(agg))
}

func TestRunsKnownComplete_IsNoForAForgeWithNoRunDeliveries(t *testing.T) {
	t.Parallel()

	agg, _ := ledgerFixture()
	run := ledgerRun(1, dashboard.CheckStatusCompleted, dashboard.CheckConclusionSuccess)
	run.Forge = dashboard.ForgeForgejo
	agg.RecordRun(run)

	assert.False(t, agg.RunsKnownComplete(dashboard.ForgeForgejo, ledgerRepo, ledgerCommit))
}

func TestRunsKnownComplete_IsNoOnceARunWasDropped(t *testing.T) {
	t.Parallel()

	agg, _ := ledgerFixture()
	for id := int64(1); id <= dashboard.MaxRunsPerCommit+1; id++ {
		agg.RecordRun(ledgerRun(id, dashboard.CheckStatusCompleted, dashboard.CheckConclusionSuccess))
	}

	assert.False(t, ledgerComplete(agg))
}

func TestRunLedger_HoldsNoMoreRunsPerCommitThanTheCap(t *testing.T) {
	t.Parallel()

	agg, _ := ledgerFixture()
	for id := int64(1); id <= dashboard.MaxRunsPerCommit+5; id++ {
		agg.RecordRun(ledgerRun(id, dashboard.CheckStatusCompleted, dashboard.CheckConclusionSuccess))
	}

	assert.Len(t, ledgerRuns(agg), dashboard.MaxRunsPerCommit)
}

func TestRunLedger_ForgetsTheLeastRecentCommitBeyondTheCap(t *testing.T) {
	t.Parallel()

	agg, now := ledgerFixture()
	agg.RecordRun(ledgerRun(1, dashboard.CheckStatusQueued, ""))
	for i := range dashboard.MaxRunCommits {
		*now = now.Add(time.Second)
		run := ledgerRun(int64(i+2), dashboard.CheckStatusQueued, "")
		run.Commit = fmt.Sprintf("c%07d", i)
		agg.RecordRun(run)
	}

	assert.Empty(t, ledgerRuns(agg))
}

func TestRunLedger_ForgetsACommitAfterADay(t *testing.T) {
	t.Parallel()

	agg, now := ledgerFixture()
	agg.RecordRun(ledgerRun(1, dashboard.CheckStatusQueued, ""))
	*now = now.Add(25 * time.Hour)

	assert.Empty(t, ledgerRuns(agg))
}

func readOf(runID int64) dashboard.Check {
	return dashboard.Check{Name: "job", RunID: runID, RunAttempt: 1, Status: dashboard.CheckStatusInProgress}
}

func compareRead(agg *dashboard.Aggregator, now *time.Time, read ...dashboard.Check) {
	began := now.Add(time.Second)
	*now = began.Add(time.Second)
	agg.CompareRuns(dashboard.ForgeGitHub, ledgerRepo, ledgerCommit, read, began)
}

func TestCompareRuns_ARunTheReadHasAndTheLedgerLacksIsCounted(t *testing.T) {
	t.Parallel()

	agg, now := ledgerFixture()
	agg.RecordRun(ledgerRun(1, dashboard.CheckStatusInProgress, ""))
	compareRead(agg, now, readOf(1), readOf(2))

	assert.Len(t, agg.RunDisagreements(), 1)
}

func TestCompareRuns_NamesTheFieldAndTheRunThatDiffered(t *testing.T) {
	t.Parallel()

	agg, now := ledgerFixture()
	compareRead(agg, now, readOf(2))

	got := agg.RunDisagreements()[0]

	assert.Equal(t, "run", got.Field)
	assert.Equal(t, int64(2), got.RunID)
}

func TestCompareRuns_ADisagreementMakesTheCommitNotComplete(t *testing.T) {
	t.Parallel()

	agg, now := ledgerFixture()
	agg.RecordRun(ledgerRun(1, dashboard.CheckStatusInProgress, ""))
	compareRead(agg, now, readOf(1), readOf(2))

	assert.False(t, ledgerComplete(agg))
}

func TestCompareRuns_ALedgerFurtherAlongThanTheReadIsCounted(t *testing.T) {
	t.Parallel()

	agg, now := ledgerFixture()
	agg.RecordRun(ledgerRun(1, dashboard.CheckStatusCompleted, dashboard.CheckConclusionSuccess))
	compareRead(agg, now, readOf(1))

	assert.Equal(t, "status", agg.RunDisagreements()[0].Field)
}

func TestCompareRuns_AgreeingStatesCountNothing(t *testing.T) {
	t.Parallel()

	agg, now := ledgerFixture()
	agg.RecordRun(ledgerRun(1, dashboard.CheckStatusInProgress, ""))
	compareRead(agg, now, readOf(1))

	assert.Empty(t, agg.RunDisagreements())
}

func TestCompareRuns_AHeldRunTheReadLacksIsNotADisagreement(t *testing.T) {
	t.Parallel()

	agg, now := ledgerFixture()
	agg.RecordRun(ledgerRun(1, dashboard.CheckStatusWaiting, ""))
	compareRead(agg, now, readOf(2))

	assert.Len(t, agg.RunDisagreements(), 1, "only run 2, which the ledger lacks")
}

func TestCompareRuns_ARunDeliveredAfterTheReadBeganIsNotCompared(t *testing.T) {
	t.Parallel()

	agg, now := ledgerFixture()
	began := *now
	*now = now.Add(time.Second)
	agg.RecordRun(ledgerRun(1, dashboard.CheckStatusCompleted, dashboard.CheckConclusionSuccess))
	agg.CompareRuns(dashboard.ForgeGitHub, ledgerRepo, ledgerCommit, []dashboard.Check{readOf(1)}, began)

	assert.Empty(t, agg.RunDisagreements())
}

func TestCompareRuns_ACheckWithNoRunProvesNothing(t *testing.T) {
	t.Parallel()

	agg, now := ledgerFixture()
	compareRead(agg, now, readOf(0))

	assert.Empty(t, agg.RunDisagreements())
}

func TestCompareRuns_ACleanReadAfterADisagreementRestoresTheCommit(t *testing.T) {
	t.Parallel()

	agg, now := ledgerFixture()
	agg.RecordRun(ledgerRun(1, dashboard.CheckStatusInProgress, ""))
	compareRead(agg, now, readOf(1), readOf(2))
	agg.RecordRun(ledgerRun(2, dashboard.CheckStatusInProgress, ""))
	compareRead(agg, now, readOf(1), readOf(2))

	assert.True(t, ledgerComplete(agg))
}

func TestCompareRuns_KeepsNoMoreDisagreementsThanTheCap(t *testing.T) {
	t.Parallel()

	agg, now := ledgerFixture()
	for id := range int64(dashboard.MaxRunDisagreements + 10) {
		compareRead(agg, now, readOf(id+1))
	}

	assert.Len(t, agg.RunDisagreements(), dashboard.MaxRunDisagreements)
}

func TestRunsKnownComplete_IsNoWhenAQueuedDeliveryFollowsAHeldRun(t *testing.T) {
	t.Parallel()

	agg, _ := ledgerFixture()
	agg.RecordRun(ledgerRun(5, dashboard.CheckStatusCompleted, "action_required"))
	agg.RecordRun(ledgerRun(5, dashboard.CheckStatusQueued, ""))

	assert.False(t, ledgerComplete(agg))
}

func TestRunsKnownComplete_IsNoWhenAWaitingDeliveryFollowsAHeldRun(t *testing.T) {
	t.Parallel()

	agg, _ := ledgerFixture()
	agg.RecordRun(ledgerRun(5, dashboard.CheckStatusCompleted, "action_required"))
	agg.RecordRun(ledgerRun(5, dashboard.CheckStatusWaiting, ""))

	assert.False(t, ledgerComplete(agg))
}

func TestRunsKnownComplete_IsNoWhenAHeldRunIsDeliveredAgain(t *testing.T) {
	t.Parallel()

	agg, _ := ledgerFixture()
	agg.RecordRun(ledgerRun(5, dashboard.CheckStatusCompleted, "action_required"))
	agg.RecordRun(ledgerRun(5, dashboard.CheckStatusCompleted, "action_required"))

	assert.False(t, ledgerComplete(agg))
}
