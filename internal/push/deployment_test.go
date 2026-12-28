package push_test

import (
	"testing"

	"github.com/alrayyes/forge-dashboard/internal/dashboard"
	"github.com/alrayyes/forge-dashboard/internal/push"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

func TestService_AFailedDeploymentNoticeNamesTheRepositoryAndOpensItsLine(t *testing.T) {
	t.Parallel()
	svc, sender := alertService(t)

	svc.DeploymentFailed(t.Context(), dashboard.ForgeGitHub, "octo-demo/widgets", "production")

	require.Equal(t, 1, sender.count())
	got := sender.sent[0].payload
	assert.Equal(t, "octo-demo/widgets: a deployment failed", got.Title)
	assert.Equal(t, "deployment:github:octo-demo/widgets:production", got.Tag)
	assert.Equal(t, "/needs-you.html?line=deployment%3Agithub%3Aocto-demo%2Fwidgets%3Aproduction", got.URL)
}

func TestService_FailedDeploymentsTurnedOffSendNothing(t *testing.T) {
	t.Parallel()
	svc, sender := alertService(t)
	p := push.DefaultPreferences()
	assert.True(t, p.DeploymentFailed, "on by default")
	p.DeploymentFailed = false
	require.NoError(t, svc.SetPreferences(t.Context(), p))

	svc.DeploymentFailed(t.Context(), dashboard.ForgeGitHub, "octo-demo/widgets", "production")

	assert.Zero(t, sender.count())
}
