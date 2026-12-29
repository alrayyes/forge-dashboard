package github_test

import (
	"net/http"
	"sync/atomic"
	"testing"

	"github.com/alrayyes/forge-dashboard/internal/dashboard"
	"github.com/alrayyes/forge-dashboard/internal/github"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

func TestFetch_ADeploymentYouCanApprove_IsListedOnBothRows(t *testing.T) {
	t.Parallel()

	result := fetchWaiting(t, []map[string]any{reviewable(true, "me")})

	for name, approval := range map[string]*dashboard.Approval{
		"pull request": result.PullRequests[0].Approval,
		"branch":       result.MainBranches[0].Approval,
	} {
		require.NotNil(t, approval, name)
		require.Len(t, approval.Runs, 1, name)
		run := approval.Runs[0]
		assert.Equal(t, int64(9), run.RunID, name)
		assert.Equal(t, "ci", run.Name, name)
		assert.Equal(t, "https://github.com/alrayyes/a/actions/runs/9", run.URL, name)
		assert.True(t, run.Deployment, name)
		assert.NotEmpty(t, run.HeadSHA, name)
	}
	assert.Equal(t, "abc123", result.PullRequests[0].Approval.Runs[0].HeadSHA)
}

func TestFetch_ADeploymentSomeoneElseReviews_ListsNoApproval(t *testing.T) {
	t.Parallel()

	result := fetchWaiting(t, []map[string]any{reviewable(false, "them")})

	assert.Nil(t, result.PullRequests[0].Approval)
	assert.Nil(t, result.MainBranches[0].Approval)
}

func TestFetch_AHeldRunOnTheDefaultBranch_IsListed(t *testing.T) {
	t.Parallel()

	var requests atomic.Int32
	srv := heldBranchServer(t, &requests, func(w http.ResponseWriter, _ *http.Request) {
		writeJSON(t, w, map[string]any{"total_count": 1, "workflow_runs": []map[string]any{{
			"id": 9, "name": "ci", "workflow_id": 7, "conclusion": "action_required",
			"head_sha": "d77a7164", "created_at": "2026-09-14T15:00:00Z",
			"html_url":        "https://github.com/alrayyes/a/actions/runs/9",
			"head_repository": map[string]any{"owner": map[string]any{"login": "someone"}},
		}}})
	})

	result := github.NewClient("test-token", srv.URL).Fetch(t.Context())

	require.Len(t, result.MainBranches, 1)
	approval := result.MainBranches[0].Approval
	require.NotNil(t, approval)
	require.Len(t, approval.Runs, 1)
	run := approval.Runs[0]
	assert.Equal(t, int64(9), run.RunID)
	assert.Equal(t, "d77a71648ce53adf4e77dc02ce7c434f55538953", run.HeadSHA)
	assert.Equal(t, "someone", run.HeadOwner)
	assert.False(t, run.Deployment)
	require.NotNil(t, run.Since)
	assert.Equal(t, "2026-09-14T15:00:00Z", run.Since.UTC().Format("2006-01-02T15:04:05Z"))
}
