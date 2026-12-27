package push_test

import (
	"testing"

	"github.com/alrayyes/forge-dashboard/internal/dashboard"
	"github.com/alrayyes/forge-dashboard/internal/push"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

func approvalService(t *testing.T) (*push.Service, *fakeSender) {
	t.Helper()
	svc, _, sender := newService(t)
	require.NoError(t, svc.Subscribe(t.Context(), phone))

	return svc, sender
}

func TestService_AHeldPullRequestRunNamesTheRepoAndTheNumber(t *testing.T) {
	t.Parallel()
	svc, sender := approvalService(t)

	svc.ApprovalNeeded(t.Context(), dashboard.ApprovalNotice{
		Forge: dashboard.ForgeGitHub, Repo: "octo-demo/widgets", PullRequest: 7, Branch: "feature",
	})

	require.Equal(t, 1, sender.count())
	got := sender.sent[0].payload
	assert.Equal(t, "octo-demo/widgets: a run needs your approval", got.Title)
	assert.Equal(t, "Pull request #7", got.Body)
	assert.Equal(t, "held:github:octo-demo/widgets#7", got.Tag)
	assert.Equal(t, "/pull-requests.html?pr=github/octo-demo/widgets/7&open=pipeline", got.URL)
}

func TestService_AWaitingDeploymentOfABranchOpensItsChecks(t *testing.T) {
	t.Parallel()
	svc, sender := approvalService(t)

	svc.ApprovalNeeded(t.Context(), dashboard.ApprovalNotice{
		Forge: dashboard.ForgeGitHub, Repo: "octo-demo/widgets", Branch: "main", Deployment: true,
	})

	require.Equal(t, 1, sender.count())
	got := sender.sent[0].payload
	assert.Equal(t, "octo-demo/widgets: a deployment needs your approval", got.Title)
	assert.Equal(t, "A deployment on main is waiting for review", got.Body)
	assert.Equal(t, "held:branch:github:octo-demo/widgets", got.Tag)
	assert.Equal(t, "/?open=pipeline&repo=github%3Aocto-demo%2Fwidgets", got.URL)
}

func TestService_TheApprovalSwitchTurnedOffSendsNothing(t *testing.T) {
	t.Parallel()
	svc, sender := approvalService(t)
	prefs := push.DefaultPreferences()
	prefs.RunHeld = false
	require.NoError(t, svc.SetPreferences(t.Context(), prefs))

	assert.False(t, svc.WantsApprovals(t.Context()))
	svc.ApprovalNeeded(t.Context(), dashboard.ApprovalNotice{Forge: dashboard.ForgeGitHub, Repo: "octo-demo/widgets", PullRequest: 7})

	assert.Zero(t, sender.count())
}

func TestService_ADeploymentReviewOnTheDefaultBranchIsLeftToTheDelivery(t *testing.T) {
	t.Parallel()
	svc, sender := approvalService(t)
	review := redChange()
	review.From, review.To, review.Review = dashboard.MainBranchRunning, dashboard.MainBranchAwaitingApproval, true

	svc.BranchStatusChanged(t.Context(), review)

	assert.Zero(t, sender.count())
}
