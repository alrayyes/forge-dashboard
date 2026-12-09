package dashboard_test

import (
	"testing"
	"time"

	"github.com/alrayyes/forge-dashboard/internal/dashboard"
	"github.com/stretchr/testify/assert"
)

// The periodic read of a pull request's checks is what the ledger is compared
// with, through the same call the check facts are.
func TestCompareChecks_SetsTheReadAgainstTheRunLedgerToo(t *testing.T) {
	t.Parallel()
	f := newTargetFixture(t)
	read := []dashboard.Check{{Name: "job", RunID: 77, RunAttempt: 1, Status: dashboard.CheckStatusInProgress}}

	f.agg.CompareChecks(dashboard.ForgeGitHub, tfRepo, 1, read, f.clock.Now().Add(time.Second))

	assert.Len(t, f.agg.RunDisagreements(), 1)
}
