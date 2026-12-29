package github_test

import (
	"testing"

	"github.com/alrayyes/forge-dashboard/internal/dashboard"
	"github.com/alrayyes/forge-dashboard/internal/github"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

func pendingOn(id int, name string) []map[string]any {
	return []map[string]any{{
		"environment": map[string]any{"id": id, "name": name}, "current_user_can_approve": true,
		"reviewers": []map[string]any{{"type": "User"}},
	}}
}

// stagingWaits is a forge where run 9 waits for a review on staging.
func stagingWaits(t *testing.T) (*deploymentForge, *github.Client) {
	t.Helper()
	f, c := newDeploymentForge(t, deployed("staging", "WAITING", shaB, nil, "2026-12-22T10:00:00Z"))
	f.set(func() { f.pending = pendingOn(1, "staging") })
	require.True(t, environmentsOf(t, sweptRow(t, c))["staging"].Attempt.CanApprove)

	return f, c
}

func approveRunNine(t *testing.T, c *github.Client) {
	t.Helper()
	require.NoError(t, c.ApproveRun(t.Context(), "alrayyes", "a", dashboard.RunApproval{RunID: 9, HeadSHA: shaB}))
}

// GitHub can go on calling staging waiting after its review, while the run has
// nothing to review yet. That answer must not hide production's review.
func TestFetch_Environments_AfterAnApproval_TheNextEnvironmentCanBeApproved(t *testing.T) {
	t.Parallel()
	f, c := stagingWaits(t)

	approveRunNine(t, c)
	f.set(func() { f.pending = nil })
	sweptRow(t, c)

	f.set(func() {
		f.pending = pendingOn(2, "production")
		f.nodes = append([]map[string]any{deployed("production", "WAITING", shaB, nil, "2026-12-22T10:05:00Z")}, f.nodes...)
	})
	c.Forget(dashboard.Fact{Kind: dashboard.FactDeployment, Forge: dashboard.ForgeGitHub, Repo: "alrayyes/a"})
	c.Forget(dashboard.Fact{Kind: dashboard.FactCheck, Commit: shaB})

	attempt := environmentsOf(t, sweptRow(t, c))["production"].Attempt
	require.NotNil(t, attempt)
	assert.Equal(t, dashboard.AttemptApproval, attempt.State)
	assert.True(t, attempt.CanApprove)
}

func TestFetch_Environments_AnApprovedEnvironmentIsNotAskedForAgain(t *testing.T) {
	t.Parallel()
	f, c := stagingWaits(t)
	before := f.reads()

	approveRunNine(t, c)
	attempt := environmentsOf(t, sweptRow(t, c))["staging"].Attempt

	assert.Greater(t, f.reads(), before, "an approval moves the deployments")
	require.NotNil(t, attempt)
	assert.Equal(t, dashboard.AttemptWaiting, attempt.State, "GitHub lags behind the approval")
	assert.False(t, attempt.CanApprove)
}
