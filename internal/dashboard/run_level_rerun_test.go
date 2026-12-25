package dashboard_test

import (
	"testing"

	"github.com/alrayyes/forge-dashboard/internal/dashboard"
	"github.com/stretchr/testify/assert"
)

// Forgejo runs a run again under the same id, and sends nothing when the new
// attempt starts: only a job's attempt number says a read is of a later
// attempt than the delivery held (#8233).

func rerunJob(attempt int64, status dashboard.CheckStatus, conclusion dashboard.CheckConclusion) dashboard.Check {
	chk := jobOfRun(9, status, conclusion)
	chk.JobAttempt = attempt

	return chk
}

func TestCompareChecks_ARunStartedAgainIsNoDifference(t *testing.T) {
	t.Parallel()
	f := newFjRunFixture(t, dashboard.ForgeForgejo)
	f.delivered(dashboard.ForgeForgejo, 9, dashboard.CheckStatusCompleted, dashboard.CheckConclusionFailure)

	// One job of the two was run again, and the other keeps its attempt.
	f.compare(dashboard.ForgeForgejo,
		rerunJob(1, dashboard.CheckStatusQueued, ""), rerunJob(2, dashboard.CheckStatusQueued, ""))

	assert.Equal(t, dashboard.FactComparisonCount{}, f.counted(dashboard.ForgeForgejo))
}

func TestCompareChecks_TheEndingOfARunStartedAgainIsNewEvidence(t *testing.T) {
	t.Parallel()
	f := newFjRunFixture(t, dashboard.ForgeForgejo)
	f.delivered(dashboard.ForgeForgejo, 9, dashboard.CheckStatusCompleted, dashboard.CheckConclusionFailure)
	f.compare(dashboard.ForgeForgejo, rerunJob(2, dashboard.CheckStatusInProgress, ""))

	f.delivered(dashboard.ForgeForgejo, 9, dashboard.CheckStatusCompleted, dashboard.CheckConclusionSuccess)
	f.compare(dashboard.ForgeForgejo, rerunJob(2, dashboard.CheckStatusCompleted, dashboard.CheckConclusionSuccess))

	assert.Equal(t, dashboard.FactComparisonCount{Agreed: 1}, f.counted(dashboard.ForgeForgejo))
}

func TestCompareChecks_AFirstAttemptStillRunningAfterItsDeliveryDiffers(t *testing.T) {
	t.Parallel()
	f := newFjRunFixture(t, dashboard.ForgeForgejo)
	f.delivered(dashboard.ForgeForgejo, 9, dashboard.CheckStatusCompleted, dashboard.CheckConclusionSuccess)

	f.compare(dashboard.ForgeForgejo, rerunJob(1, dashboard.CheckStatusInProgress, ""))

	assert.Equal(t, dashboard.FactComparisonCount{Differed: 1}, f.counted(dashboard.ForgeForgejo))
}
