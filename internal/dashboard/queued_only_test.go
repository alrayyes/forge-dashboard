package dashboard_test

import (
	"testing"

	"github.com/alrayyes/forge-dashboard/internal/dashboard"
	"github.com/stretchr/testify/assert"
)

// A pipeline with nothing running is queued when every unfinished check is
// known to wait for a runner, whether or not some have finished. The ci state
// stays pending for it (#6660, #9047).
func TestIsQueuedOnly(t *testing.T) {
	t.Parallel()

	tests := []struct {
		name string
		pr   dashboard.PullRequest
		want bool
	}{
		{"all queued, none running", dashboard.PullRequest{
			CI: dashboard.CIPending, Checks: dashboard.CheckCounts{Waiting: 3, Queued: 3},
		}, true},
		{"part way through, the rest queued", dashboard.PullRequest{
			CI: dashboard.CIPending, Checks: dashboard.CheckCounts{Passed: 2, Waiting: 1, Queued: 1},
		}, true},
		{"only skipped checks finished", dashboard.PullRequest{
			CI: dashboard.CIPending, Checks: dashboard.CheckCounts{Passed: 2, Skipped: 2, Waiting: 1, Queued: 1},
		}, true},
		{"one failed, the rest queued, still pending", dashboard.PullRequest{
			CI: dashboard.CIPending, Checks: dashboard.CheckCounts{Failed: 1, Waiting: 1, Queued: 1},
		}, false},
		{"one running, one queued", dashboard.PullRequest{
			CI: dashboard.CIPending, Checks: dashboard.CheckCounts{Running: 1, Waiting: 1, Queued: 1},
		}, false},
		{"finished and queued, one the forge does not call queued", dashboard.PullRequest{
			CI: dashboard.CIPending, Checks: dashboard.CheckCounts{Passed: 2, Waiting: 2, Queued: 1},
		}, false},
		{"held for approval", dashboard.PullRequest{
			CI: dashboard.CIPending, AwaitingWorkflowApproval: true,
			Checks: dashboard.CheckCounts{Waiting: 1, Queued: 1, Held: 1},
		}, false},
		{"flagged awaiting approval, no held count", dashboard.PullRequest{
			CI: dashboard.CIPending, AwaitingWorkflowApproval: true,
			Checks: dashboard.CheckCounts{Waiting: 1, Queued: 1},
		}, false},
		{"held run beside queued job", dashboard.PullRequest{
			CI: dashboard.CIPending, Checks: dashboard.CheckCounts{Waiting: 1, Queued: 1, Held: 1},
		}, false},
		{"waiting the forge does not call queued", dashboard.PullRequest{
			CI: dashboard.CIPending, Checks: dashboard.CheckCounts{Waiting: 2, Queued: 1},
		}, false},
		{"no checks listed yet", dashboard.PullRequest{CI: dashboard.CIPending}, false},
		{"checks still being listed", dashboard.PullRequest{
			CI: dashboard.CIPending, ChecksIncomplete: true, Checks: dashboard.CheckCounts{Waiting: 1, Queued: 1},
		}, false},
		{"an ungradable check", dashboard.PullRequest{
			CI: dashboard.CIPending, Checks: dashboard.CheckCounts{Waiting: 1, Queued: 1, Unknown: 1},
		}, false},
		{"passed", dashboard.PullRequest{CI: dashboard.CISuccess, Checks: dashboard.CheckCounts{Passed: 1}}, false},
		{"failed", dashboard.PullRequest{
			CI: dashboard.CIFailure, Checks: dashboard.CheckCounts{Failed: 1, Waiting: 1, Queued: 1},
		}, false},
	}

	for _, tc := range tests {
		t.Run(tc.name, func(t *testing.T) {
			t.Parallel()

			assert.Equal(t, tc.want, dashboard.IsQueuedOnly(tc.pr))
		})
	}
}

func TestMainBranch_IsQueuedOnly(t *testing.T) {
	t.Parallel()

	queued := dashboard.CheckCounts{Waiting: 2, Queued: 2}
	partly := dashboard.CheckCounts{Passed: 3, Waiting: 2, Queued: 2}

	assert.True(t, dashboard.MainBranch{Status: dashboard.MainBranchRunning, Checks: partly}.IsQueuedOnly(), "partly run")

	assert.True(t, dashboard.MainBranch{Status: dashboard.MainBranchRunning, Checks: queued}.IsQueuedOnly())
	assert.False(t, dashboard.MainBranch{
		Status: dashboard.MainBranchRunning, Checks: dashboard.CheckCounts{Running: 1, Waiting: 1, Queued: 1},
	}.IsQueuedOnly(), "one running")
	assert.False(t, dashboard.MainBranch{
		Status: dashboard.MainBranchAwaitingApproval, Checks: queued,
	}.IsQueuedOnly(), "held for approval keeps its own state")
	assert.False(t, dashboard.MainBranch{
		Status: dashboard.MainBranchRunning, Checks: dashboard.CheckCounts{Waiting: 2, Queued: 2, Held: 1},
	}.IsQueuedOnly(), "a held run beside queued jobs")
	assert.False(t, dashboard.MainBranch{Status: dashboard.MainBranchPassed}.IsQueuedOnly())
}
