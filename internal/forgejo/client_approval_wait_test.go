package forgejo_test

import (
	"testing"

	"github.com/stretchr/testify/assert"

	"github.com/alrayyes/forge-dashboard/internal/dashboard"
)

// Forgejo has no run held for approval, so that is a known "no", not an
// unknown.
func TestListOpenPullRequests_RunAwaitingApprovalIsNo(t *testing.T) {
	t.Parallel()

	f := forge{
		statuses: []map[string]string{jobStatus("pending", "ci / lint (pull_request)", 2, 0)},
		runs:     []map[string]any{actionsRun(12, 2, "running", nil)},
		jobs:     map[int][]string{12: {}},
		state:    "pending",
	}

	assert.Equal(t, dashboard.ApprovalWaitNo, f.pullRequest(t).RunAwaitingApproval)
}
