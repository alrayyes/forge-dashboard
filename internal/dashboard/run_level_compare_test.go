package dashboard_test

import (
	"testing"
	"time"

	"github.com/alrayyes/forge-dashboard/internal/dashboard"
	"github.com/stretchr/testify/assert"
)

// A Forgejo run delivery says only how a whole run ended. It is set against
// what a read says of the same run, and counted as a check comparison, so the
// comparison record shows whether Forgejo's run deliveries can be believed. It
// changes nothing shown (#8233).

const (
	fjRepo   = "o/f"
	fjCommit = "3333333333333333333333333333333333333333"
)

type fjRunFixture struct {
	agg *dashboard.Aggregator
	now *time.Time
}

func newFjRunFixture(t *testing.T, forge dashboard.Forge) *fjRunFixture {
	t.Helper()

	now := time.Date(2026, 12, 22, 9, 0, 0, 0, time.UTC)
	src := newBatchSource()
	src.setRepo(fjRepo, []dashboard.PullRequest{{
		Forge: forge, Repo: fjRepo, Number: 1, Title: "one", BaseBranch: "main", HeadBranch: "x", HeadSHA: fjCommit,
	}})
	agg := dashboard.NewAggregator([]dashboard.Source{src}, dashboard.WithClock(func() time.Time { return now }))
	agg.Refresh(t.Context())

	return &fjRunFixture{agg: agg, now: &now}
}

func (f *fjRunFixture) delivered(forge dashboard.Forge, id int64, status dashboard.CheckStatus, conclusion dashboard.CheckConclusion) {
	f.agg.RecordRun(dashboard.RunFact{
		Forge: forge, Repo: fjRepo, Commit: fjCommit, RunID: id, Status: status, Conclusion: conclusion,
	})
}

// compare is a read that began a second after the last delivery.
func (f *fjRunFixture) compare(forge dashboard.Forge, reads ...dashboard.Check) {
	began := f.now.Add(time.Second)
	*f.now = began.Add(time.Second)
	f.agg.CompareChecks(forge, fjRepo, 1, reads, began)
}

func (f *fjRunFixture) counted(forge dashboard.Forge) dashboard.FactComparisonCount {
	return f.agg.FactComparisons(forge, dashboard.FactCheck)
}

func jobOfRun(id int64, status dashboard.CheckStatus, conclusion dashboard.CheckConclusion) dashboard.Check {
	return dashboard.Check{
		Name: "job", RunID: id, Status: dashboard.CheckStatusCompleted, Conclusion: dashboard.CheckConclusionSuccess,
		Run: &dashboard.RunFacts{Status: status, Conclusion: conclusion},
	}
}

func TestCompareChecks_AForgejoRunThatAgreesWithTheReadIsCounted(t *testing.T) {
	t.Parallel()
	f := newFjRunFixture(t, dashboard.ForgeForgejo)
	f.delivered(dashboard.ForgeForgejo, 9, dashboard.CheckStatusCompleted, dashboard.CheckConclusionSuccess)

	f.compare(dashboard.ForgeForgejo, jobOfRun(9, dashboard.CheckStatusCompleted, dashboard.CheckConclusionSuccess))

	assert.Equal(t, dashboard.FactComparisonCount{Agreed: 1}, f.counted(dashboard.ForgeForgejo))
}

func TestCompareChecks_ARunTheReadMeetsAgainIsOneAgreement(t *testing.T) {
	t.Parallel()
	f := newFjRunFixture(t, dashboard.ForgeForgejo)
	f.delivered(dashboard.ForgeForgejo, 9, dashboard.CheckStatusCompleted, dashboard.CheckConclusionSuccess)
	read := jobOfRun(9, dashboard.CheckStatusCompleted, dashboard.CheckConclusionSuccess)

	f.compare(dashboard.ForgeForgejo, read)
	f.compare(dashboard.ForgeForgejo, read)

	assert.Equal(t, 1, f.counted(dashboard.ForgeForgejo).Agreed)
}

func TestCompareChecks_TheJobsOfOneRunAreOneComparison(t *testing.T) {
	t.Parallel()
	f := newFjRunFixture(t, dashboard.ForgeForgejo)
	f.delivered(dashboard.ForgeForgejo, 9, dashboard.CheckStatusCompleted, dashboard.CheckConclusionFailure)
	read := jobOfRun(9, dashboard.CheckStatusCompleted, dashboard.CheckConclusionFailure)

	f.compare(dashboard.ForgeForgejo, read, read, read)

	assert.Equal(t, dashboard.FactComparisonCount{Agreed: 1}, f.counted(dashboard.ForgeForgejo))
}

func TestCompareChecks_ARunDeliveredAgainIsNoNewEvidence(t *testing.T) {
	t.Parallel()
	f := newFjRunFixture(t, dashboard.ForgeForgejo)
	read := jobOfRun(9, dashboard.CheckStatusCompleted, dashboard.CheckConclusionSuccess)
	f.delivered(dashboard.ForgeForgejo, 9, dashboard.CheckStatusCompleted, dashboard.CheckConclusionSuccess)
	f.compare(dashboard.ForgeForgejo, read)

	f.delivered(dashboard.ForgeForgejo, 9, dashboard.CheckStatusCompleted, dashboard.CheckConclusionSuccess)
	f.compare(dashboard.ForgeForgejo, read)

	assert.Equal(t, 1, f.counted(dashboard.ForgeForgejo).Agreed)
}

func TestCompareChecks_ARunThatEndedAgainIsNewEvidence(t *testing.T) {
	t.Parallel()
	f := newFjRunFixture(t, dashboard.ForgeForgejo)
	f.delivered(dashboard.ForgeForgejo, 9, dashboard.CheckStatusCompleted, dashboard.CheckConclusionFailure)
	f.compare(dashboard.ForgeForgejo, jobOfRun(9, dashboard.CheckStatusCompleted, dashboard.CheckConclusionFailure))

	f.delivered(dashboard.ForgeForgejo, 9, dashboard.CheckStatusCompleted, dashboard.CheckConclusionSuccess)
	f.compare(dashboard.ForgeForgejo, jobOfRun(9, dashboard.CheckStatusCompleted, dashboard.CheckConclusionSuccess))

	assert.Equal(t, 2, f.counted(dashboard.ForgeForgejo).Agreed)
}

func TestCompareChecks_TheJobsOfOneRunAreOneDifference(t *testing.T) {
	t.Parallel()
	f := newFjRunFixture(t, dashboard.ForgeForgejo)
	f.delivered(dashboard.ForgeForgejo, 9, dashboard.CheckStatusCompleted, dashboard.CheckConclusionSuccess)
	read := jobOfRun(9, dashboard.CheckStatusCompleted, dashboard.CheckConclusionFailure)

	f.compare(dashboard.ForgeForgejo, read, read, read)

	assert.Equal(t, dashboard.FactComparisonCount{Differed: 1}, f.counted(dashboard.ForgeForgejo))
}

func TestCompareChecks_AReadWithNoStatusForItsRunProvesNothing(t *testing.T) {
	t.Parallel()
	f := newFjRunFixture(t, dashboard.ForgeForgejo)
	f.delivered(dashboard.ForgeForgejo, 9, dashboard.CheckStatusCompleted, dashboard.CheckConclusionSuccess)

	f.compare(dashboard.ForgeForgejo, jobOfRun(9, "", ""))

	assert.Equal(t, dashboard.FactComparisonCount{}, f.counted(dashboard.ForgeForgejo))
}

func TestCompareChecks_ARunStillGoingWhenItsDeliveryCameInIsADifference(t *testing.T) {
	t.Parallel()
	f := newFjRunFixture(t, dashboard.ForgeForgejo)
	f.delivered(dashboard.ForgeForgejo, 9, dashboard.CheckStatusCompleted, dashboard.CheckConclusionSuccess)

	f.compare(dashboard.ForgeForgejo, jobOfRun(9, dashboard.CheckStatusInProgress, ""))

	assert.Equal(t, dashboard.FactComparisonCount{Differed: 1}, f.counted(dashboard.ForgeForgejo))
}

func TestCompareChecks_ARunThatEndedAnotherWayIsADifference(t *testing.T) {
	t.Parallel()
	f := newFjRunFixture(t, dashboard.ForgeForgejo)
	f.delivered(dashboard.ForgeForgejo, 9, dashboard.CheckStatusCompleted, dashboard.CheckConclusionSuccess)

	f.compare(dashboard.ForgeForgejo, jobOfRun(9, dashboard.CheckStatusCompleted, dashboard.CheckConclusionFailure))

	assert.Equal(t, dashboard.FactComparisonCount{Differed: 1}, f.counted(dashboard.ForgeForgejo))
}

func TestCompareChecks_ADifferenceIsRecordedWithItsField(t *testing.T) {
	t.Parallel()
	f := newFjRunFixture(t, dashboard.ForgeForgejo)
	f.delivered(dashboard.ForgeForgejo, 9, dashboard.CheckStatusCompleted, dashboard.CheckConclusionSuccess)

	f.compare(dashboard.ForgeForgejo, jobOfRun(9, dashboard.CheckStatusCompleted, dashboard.CheckConclusionFailure))

	got := f.agg.CheckDisagreements()
	if assert.Len(t, got, 1) {
		assert.Equal(t, "conclusion", got[0].Field)
		assert.Equal(t, "success", got[0].Fact)
		assert.Equal(t, "failure", got[0].Read)
	}
}

func TestCompareChecks_ADeliveryThatCameAfterTheReadBeganIsNotCompared(t *testing.T) {
	t.Parallel()
	f := newFjRunFixture(t, dashboard.ForgeForgejo)
	began := f.now.Add(-time.Second)
	f.delivered(dashboard.ForgeForgejo, 9, dashboard.CheckStatusCompleted, dashboard.CheckConclusionSuccess)

	f.agg.CompareChecks(dashboard.ForgeForgejo, fjRepo, 1,
		[]dashboard.Check{jobOfRun(9, dashboard.CheckStatusInProgress, "")}, began)

	assert.Equal(t, dashboard.FactComparisonCount{}, f.counted(dashboard.ForgeForgejo))
}

func TestCompareChecks_ARunTheLedgerNeverHeardOfProvesNothing(t *testing.T) {
	t.Parallel()
	f := newFjRunFixture(t, dashboard.ForgeForgejo)

	f.compare(dashboard.ForgeForgejo, jobOfRun(9, dashboard.CheckStatusCompleted, dashboard.CheckConclusionSuccess))

	assert.Equal(t, dashboard.FactComparisonCount{}, f.counted(dashboard.ForgeForgejo))
}

func TestCompareChecks_AReadThatSaysNothingOfItsRunProvesNothing(t *testing.T) {
	t.Parallel()
	f := newFjRunFixture(t, dashboard.ForgeForgejo)
	f.delivered(dashboard.ForgeForgejo, 9, dashboard.CheckStatusCompleted, dashboard.CheckConclusionSuccess)
	bare := jobOfRun(9, "", "")
	bare.Run = nil

	f.compare(dashboard.ForgeForgejo, bare)

	assert.Equal(t, dashboard.FactComparisonCount{}, f.counted(dashboard.ForgeForgejo))
}

func TestCompareChecks_ACompletedReadWithNoConclusionProvesNothing(t *testing.T) {
	t.Parallel()
	f := newFjRunFixture(t, dashboard.ForgeForgejo)
	f.delivered(dashboard.ForgeForgejo, 9, dashboard.CheckStatusCompleted, dashboard.CheckConclusionSuccess)

	f.compare(dashboard.ForgeForgejo, jobOfRun(9, dashboard.CheckStatusCompleted, ""))

	assert.Equal(t, dashboard.FactComparisonCount{}, f.counted(dashboard.ForgeForgejo))
}

func TestCompareChecks_ACompletedDeliveryWithNoConclusionProvesNothing(t *testing.T) {
	t.Parallel()
	f := newFjRunFixture(t, dashboard.ForgeForgejo)
	f.delivered(dashboard.ForgeForgejo, 9, dashboard.CheckStatusCompleted, "")

	f.compare(dashboard.ForgeForgejo, jobOfRun(9, dashboard.CheckStatusCompleted, dashboard.CheckConclusionSuccess))

	assert.Equal(t, dashboard.FactComparisonCount{}, f.counted(dashboard.ForgeForgejo))
}

func TestCompareChecks_ARunStillGoingProvesNothing(t *testing.T) {
	t.Parallel()
	f := newFjRunFixture(t, dashboard.ForgeForgejo)
	f.delivered(dashboard.ForgeForgejo, 9, dashboard.CheckStatusInProgress, "")

	f.compare(dashboard.ForgeForgejo, jobOfRun(9, dashboard.CheckStatusQueued, ""))

	assert.Equal(t, dashboard.FactComparisonCount{}, f.counted(dashboard.ForgeForgejo))
}

// GitHub's runs are compared through the ledger and its check facts. The
// Forgejo comparison must not count them twice.
func TestCompareChecks_AGitHubRunIsNotCountedAsACheckComparison(t *testing.T) {
	t.Parallel()
	f := newFjRunFixture(t, dashboard.ForgeGitHub)
	f.delivered(dashboard.ForgeGitHub, 9, dashboard.CheckStatusCompleted, dashboard.CheckConclusionSuccess)

	f.compare(dashboard.ForgeGitHub, jobOfRun(9, dashboard.CheckStatusCompleted, dashboard.CheckConclusionFailure))

	assert.Equal(t, dashboard.FactComparisonCount{}, f.counted(dashboard.ForgeGitHub))
}

// Twenty agreeing comparisons prove a forge's check facts and mark pull
// requests as being rechecked. A run delivery is no check fact, so it can't.
func TestCompareChecks_AForgejoRunNeverMarksAPullRequest(t *testing.T) {
	t.Parallel()
	f := newFjRunFixture(t, dashboard.ForgeForgejo)
	for id := int64(1); id <= 25; id++ {
		f.delivered(dashboard.ForgeForgejo, id, dashboard.CheckStatusCompleted, dashboard.CheckConclusionSuccess)
		f.compare(dashboard.ForgeForgejo, jobOfRun(id, dashboard.CheckStatusCompleted, dashboard.CheckConclusionSuccess))
	}

	assert.Equal(t, 25, f.counted(dashboard.ForgeForgejo).Agreed)
	assert.False(t, f.agg.Get().PullRequests[0].Rechecking)
}
