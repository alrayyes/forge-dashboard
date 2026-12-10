package api

import (
	"testing"

	"github.com/alrayyes/forge-dashboard/internal/dashboard"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

// The pills on the Issues page carry the same queuedOnly answer as the pull
// request row, with ci unchanged (#6660).
func TestPullRequestPills_CarryQueuedOnly(t *testing.T) {
	t.Parallel()

	pills := boardSettings{}.pullRequestPills([]dashboard.PullRequest{
		{Repo: "o/a", Number: 1, CI: dashboard.CIPending, Checks: dashboard.CheckCounts{Waiting: 2, Queued: 2}},
		{Repo: "o/a", Number: 2, CI: dashboard.CIPending, Checks: dashboard.CheckCounts{Running: 1, Waiting: 1, Queued: 1}},
	})
	require.Len(t, pills, 2)

	assert.True(t, pills[0].QueuedOnly)
	assert.False(t, pills[1].QueuedOnly)
	assert.Equal(t, dashboard.CIPending, pills[0].CI, "ci is unchanged")
}
