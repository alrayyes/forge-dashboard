package forgejo_test

import (
	"testing"

	"github.com/alrayyes/forge-dashboard/internal/dashboard"
	"github.com/stretchr/testify/assert"
)

// Forgejo has no run held for approval, so that is a known "no", not an
// unknown.
func TestListOpenPullRequests_RunAwaitingApprovalIsNotWaiting(t *testing.T) {
	t.Parallel()

	f := forge{
		statuses: []map[string]string{jobStatus("pending", "ci / lint (pull_request)", 2, 0)},
		runs:     []map[string]any{actionsRun(12, 2, "running", nil)},
		jobs:     map[int][]string{12: {}},
		state:    "pending",
	}

	assert.Equal(t, dashboard.ApprovalWaitNotWaiting, f.pullRequest(t).RunAwaitingApproval)
}
