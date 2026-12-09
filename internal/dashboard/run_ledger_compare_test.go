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

// Forgejo sends no run deliveries, so a read of its checks has nothing to be
// set against.
func TestCompareChecks_ADisagreementIsNotCountedForAForgeWithNoRunDeliveries(t *testing.T) {
	t.Parallel()
	src := newBatchSource()
	src.setRepo("o/f", []dashboard.PullRequest{{Forge: dashboard.ForgeForgejo, Repo: "o/f", Number: 1, Title: "one", BaseBranch: "main", HeadBranch: "x", HeadSHA: tfHeadSHA}})
	agg := dashboard.NewAggregator([]dashboard.Source{src})
	agg.Refresh(t.Context())
	read := []dashboard.Check{{Name: "job", RunID: 77, RunAttempt: 1, Status: dashboard.CheckStatusInProgress}}

	agg.CompareChecks(dashboard.ForgeForgejo, "o/f", 1, read, time.Now().Add(time.Hour))

	assert.Empty(t, agg.RunDisagreements())
}

func TestCompareChecks_AForgeWithNoRunDeliveriesLeavesTheLedgerEmpty(t *testing.T) {
	t.Parallel()
	src := newBatchSource()
	src.setRepo("o/f", []dashboard.PullRequest{{Forge: dashboard.ForgeForgejo, Repo: "o/f", Number: 1, Title: "one", BaseBranch: "main", HeadBranch: "x", HeadSHA: tfHeadSHA}})
	agg := dashboard.NewAggregator([]dashboard.Source{src})
	agg.Refresh(t.Context())
	read := []dashboard.Check{{Name: "job", RunID: 77, RunAttempt: 1, Status: dashboard.CheckStatusInProgress}}

	agg.CompareChecks(dashboard.ForgeForgejo, "o/f", 1, read, time.Now().Add(time.Hour))

	assert.Empty(t, agg.Runs(dashboard.ForgeForgejo, "o/f", tfHeadSHA))
}
