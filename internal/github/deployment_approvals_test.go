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

// deliverDeployment is a deployment_status delivery reaching the client.
func deliverDeployment(c *github.Client) {
	c.Forget(dashboard.Fact{Kind: dashboard.FactDeployment, Forge: dashboard.ForgeGitHub, Repo: "alrayyes/a"})
}

// The deployment alone says a run waits. The runs list only names it, and it
// can be behind, unreadable or longer than the one page read.
func TestFetch_DeploymentApprovals_ListedWhateverTheRunsListSays(t *testing.T) {
	t.Parallel()
	for name, tc := range map[string]struct {
		change func(f *deploymentForge)
		name   string
		since  bool
	}{
		"the list says in progress": {change: func(f *deploymentForge) { f.runs[0]["status"] = "in_progress" }, name: "Release", since: true},
		"the list is unreadable":    {change: func(f *deploymentForge) { f.runsDown = true }, name: "Deployment"},
		"the run is on a later page": {
			change: func(f *deploymentForge) { f.runs = nil }, name: "Deployment",
		},
	} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()
			f, c := releaseWaits(t, pendingOn(1, "production"))
			f.set(func() {
				f.nodes = []map[string]any{deployed("production", "IN_PROGRESS", shaB, tagRef("v1.2.0"), "2026-12-22T10:00:00Z")}
				tc.change(f)
			})
			require.Empty(t, sweptRow(t, c).DeploymentApprovals)
			f.set(func() {
				f.nodes = []map[string]any{deployed("production", "WAITING", shaB, tagRef("v1.2.0"), "2026-12-22T10:00:00Z")}
			})
			deliverDeployment(c)

			got := sweptRow(t, c).DeploymentApprovals

			require.Len(t, got, 1)
			require.Len(t, got[0].Runs, 1)
			run := got[0].Runs[0]
			assert.Equal(t, tc.since, run.Since != nil)
			run.Since = nil
			assert.Equal(t, dashboard.ApprovalRun{
				RunID: 9, Name: tc.name, URL: "https://github.com/alrayyes/a/actions/runs/9",
				HeadSHA: shaB, HeadOwner: "alrayyes", Deployment: true,
				Environments: []string{"production"}, Tag: "v1.2.0",
			}, run)
		})
	}
}

// A later job of the run can ask for the environment just approved. That wait
// is a new deployment, so the memory of the approval says nothing about it.
func TestFetch_DeploymentApprovals_ASecondWaitAfterAnApprovalIsListed(t *testing.T) {
	t.Parallel()
	f, c := releaseWaits(t, pendingOn(1, "production"))
	require.Len(t, sweptRow(t, c).DeploymentApprovals, 1)
	approveRunNine(t, c)
	require.Empty(t, sweptRow(t, c).DeploymentApprovals)
	f.set(func() {
		f.nodes = []map[string]any{
			deployed("production", "WAITING", shaB, tagRef("v1.2.0"), "2026-12-22T10:00:30Z"),
			deployed("production", "SUCCESS", shaB, tagRef("v1.2.0"), "2026-12-22T10:00:00Z"),
		}
	})
	deliverDeployment(c)

	assert.Len(t, sweptRow(t, c).DeploymentApprovals, 1)
}

// The wait kept for a run is as old as the deployments it was read for.
func TestFetch_DeploymentApprovals_ADeploymentDeliveryAsksAboutTheWaitAgain(t *testing.T) {
	t.Parallel()
	f, c := releaseWaits(t, []map[string]any{})
	require.Empty(t, sweptRow(t, c).DeploymentApprovals)
	f.set(func() { f.pending = pendingOn(1, "production") })
	deliverDeployment(c)

	assert.Len(t, sweptRow(t, c).DeploymentApprovals, 1)
}

// A wait that is cancelled or rejected ends the deployment.
func TestFetch_DeploymentApprovals_AnEndedWaitIsDropped(t *testing.T) {
	t.Parallel()
	for name, state := range map[string]string{"cancelled": "INACTIVE", "rejected": "FAILURE"} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()
			f, c := releaseWaits(t, pendingOn(1, "production"))
			require.Len(t, sweptRow(t, c).DeploymentApprovals, 1)
			f.set(func() {
				f.nodes = []map[string]any{deployed("production", state, shaB, tagRef("v1.2.0"), "2026-12-22T10:00:00Z")}
				f.pending = []map[string]any{}
			})
			deliverDeployment(c)

			assert.Empty(t, sweptRow(t, c).DeploymentApprovals)
		})
	}
}
