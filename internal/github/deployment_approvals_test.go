package github_test

import (
	"testing"
	"time"

	"github.com/alrayyes/forge-dashboard/internal/dashboard"
	"github.com/alrayyes/forge-dashboard/internal/github"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

// releaseWaits is a forge where run 9, started by a tag, waits for a review.
func releaseWaits(t *testing.T, pending []map[string]any, nodes ...map[string]any) (*deploymentForge, *github.Client) {
	t.Helper()
	if len(nodes) == 0 {
		nodes = []map[string]any{deployed("production", "WAITING", shaB, tagRef("v1.2.0"), "2026-12-22T10:00:00Z")}
	}
	f, c := newDeploymentForge(t, nodes...)
	f.set(func() {
		f.pending = pending
		f.runs = []map[string]any{{
			"id": 9, "name": "Release", "status": "waiting", "head_sha": shaB,
			"html_url": "https://github.com/alrayyes/a/actions/runs/9", "created_at": "2026-12-22T09:59:00Z",
		}}
	})

	return f, c
}

func TestFetch_DeploymentApprovals_ATagDeploymentIsListed(t *testing.T) {
	t.Parallel()
	_, c := releaseWaits(t, pendingOn(1, "production"))

	got := sweptRow(t, c).DeploymentApprovals

	require.Len(t, got, 1)
	require.Len(t, got[0].Runs, 1)
	since := utc(22, 10).Add(-time.Minute)
	assert.Equal(t, dashboard.ApprovalRun{
		RunID: 9, Name: "Release", URL: "https://github.com/alrayyes/a/actions/runs/9",
		HeadSHA: shaB, HeadOwner: "alrayyes", Deployment: true, Since: got[0].Runs[0].Since,
		Environments: []string{"production"}, Tag: "v1.2.0",
	}, got[0].Runs[0])
	require.NotNil(t, got[0].Runs[0].Since)
	assert.True(t, since.Equal(*got[0].Runs[0].Since))
}

func TestFetch_DeploymentApprovals_OneRunIsOneLineNamingEveryEnvironment(t *testing.T) {
	t.Parallel()
	pending := append(pendingOn(1, "production"), pendingOn(2, "production-eu")...)
	_, c := releaseWaits(t, pending,
		deployed("production-eu", "WAITING", shaB, tagRef("v1.2.0"), "2026-12-22T10:00:00Z"),
		deployed("production", "WAITING", shaB, tagRef("v1.2.0"), "2026-12-22T10:00:00Z"),
	)

	got := sweptRow(t, c).DeploymentApprovals

	require.Len(t, got, 1)
	require.Len(t, got[0].Runs, 1)
	assert.Equal(t, []string{"production", "production-eu"}, got[0].Runs[0].Environments)
}

// A newer deployment of the same environment doesn't end an older one's wait.
func TestFetch_DeploymentApprovals_AnOlderWaitIsStillListed(t *testing.T) {
	t.Parallel()
	_, c := releaseWaits(t, pendingOn(1, "production"),
		deployed("production", "SUCCESS", shaA, nil, "2026-12-23T10:00:00Z"),
		deployed("production", "WAITING", shaB, tagRef("v1.2.0"), "2026-12-22T10:00:00Z"),
	)

	assert.Len(t, sweptRow(t, c).DeploymentApprovals, 1)
}

func TestFetch_DeploymentApprovals_NoneForSomeoneWhoCannotApprove(t *testing.T) {
	t.Parallel()
	pending := pendingOn(1, "production")
	pending[0]["current_user_can_approve"] = false
	f, c := releaseWaits(t, pending)

	assert.Empty(t, sweptRow(t, c).DeploymentApprovals)
	assert.NotContains(t, f.runLists, shaB, "the run is read only for a wait the user can approve")
}

func TestFetch_DeploymentApprovals_AnApprovedRunIsNotListedAgain(t *testing.T) {
	t.Parallel()
	_, c := releaseWaits(t, pendingOn(1, "production"))
	require.Len(t, sweptRow(t, c).DeploymentApprovals, 1)

	approveRunNine(t, c)

	assert.Empty(t, sweptRow(t, c).DeploymentApprovals, "GitHub lags behind the approval")
}
