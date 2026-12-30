package api

import (
	"testing"

	"github.com/alrayyes/forge-dashboard/internal/dashboard"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

// A linked pill says what the pull request's row says about a failure beside a
// held run (#9196).
func TestPullRequestPills_CarryFailingCI(t *testing.T) {
	t.Parallel()

	pills := boardSettings{}.pullRequestPills([]dashboard.PullRequest{
		{Repo: "o/a", Number: 1, CI: dashboard.CIFailure, AwaitingWorkflowApproval: true},
		{Repo: "o/a", Number: 2, CI: dashboard.CIFailure, AwaitingWorkflowApproval: true, FailingOnlyForApproval: true},
	})
	require.Len(t, pills, 2)

	assert.True(t, pills[0].FailingCI)
	assert.False(t, pills[1].FailingCI)
}
