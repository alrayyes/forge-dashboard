package api

import (
	"encoding/json"
	"testing"
	"time"

	"github.com/alrayyes/forge-dashboard/internal/dashboard"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

// A default branch whose runs all wait for a runner says so beside its
// unchanged status (#6660).
func TestBuildMainBranchesResponse_QueuedOnly(t *testing.T) {
	t.Parallel()

	rows := []dashboard.MainBranch{
		{FullName: "a/queued", Status: dashboard.MainBranchRunning, Checks: dashboard.CheckCounts{Waiting: 2, Queued: 2}},
		{FullName: "a/running", Status: dashboard.MainBranchRunning, Checks: dashboard.CheckCounts{Running: 1, Waiting: 1, Queued: 1}},
		{FullName: "a/held", Status: dashboard.MainBranchAwaitingApproval, Checks: dashboard.CheckCounts{Waiting: 1, Queued: 1}},
	}

	body, err := json.Marshal(buildMainBranchesResponse(time.Time{}, nil, rows, nil))
	require.NoError(t, err)

	var got struct {
		Branches []struct {
			Status     string `json:"status"`
			QueuedOnly bool   `json:"queuedOnly"`
		} `json:"branches"`
	}
	require.NoError(t, json.Unmarshal(body, &got))
	require.Len(t, got.Branches, 3)

	assert.Equal(t, "running", got.Branches[0].Status, "status is unchanged")
	assert.True(t, got.Branches[0].QueuedOnly)
	assert.False(t, got.Branches[1].QueuedOnly)
	assert.Equal(t, "awaiting_approval", got.Branches[2].Status)
	assert.False(t, got.Branches[2].QueuedOnly)
}

// A pull request waiting only for a runner says so, with ci unchanged.
func TestPullRequestViews_CarryQueuedOnly(t *testing.T) {
	t.Parallel()

	prs := []dashboard.PullRequest{
		{Repo: "o/a", Number: 1, CI: dashboard.CIPending, Checks: dashboard.CheckCounts{Waiting: 2, Queued: 2}},
		{Repo: "o/a", Number: 2, CI: dashboard.CIPending, Checks: dashboard.CheckCounts{Running: 1, Waiting: 1, Queued: 1}},
	}
	views, _, _ := boardSettings{now: time.Now()}.pullRequestViews(prs, boardView{})
	require.Len(t, views, 2)

	byNumber := map[int]pullRequestView{}
	for _, v := range views {
		byNumber[v.Number] = v
	}
	assert.True(t, byNumber[1].QueuedOnly)
	assert.False(t, byNumber[2].QueuedOnly)
	assert.Equal(t, dashboard.CIPending, byNumber[1].CI, "ci is unchanged")
}
