package push_test

import (
	"testing"

	"github.com/alrayyes/forge-dashboard/internal/dashboard"
	"github.com/alrayyes/forge-dashboard/internal/push"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

func TestService_AVulnerabilityReportNamesTheRepoAndOpensItsAlerts(t *testing.T) {
	t.Parallel()
	svc, sender := alertService(t)

	svc.VulnerabilityReported(t.Context(), dashboard.ForgeGitHub, "octo-demo/widgets", "GHSA-demo-1")

	require.Equal(t, 1, sender.count())
	got := sender.sent[0].payload
	assert.Equal(t, "octo-demo/widgets: a vulnerability was reported privately", got.Title)
	assert.Equal(t, "Open Forge Board to see it", got.Body)
	assert.Equal(t, "report:github:octo-demo/widgets:GHSA-demo-1", got.Tag)
	assert.Equal(t, "/?open=alerts&repo=github%3Aocto-demo%2Fwidgets", got.URL)
}

func TestService_TheVulnerabilityReportKindTurnedOffSendsNothing(t *testing.T) {
	t.Parallel()
	svc, sender := alertService(t)
	p := push.DefaultPreferences()
	p.VulnerabilityReported = false
	require.NoError(t, svc.SetPreferences(t.Context(), p))

	svc.VulnerabilityReported(t.Context(), dashboard.ForgeGitHub, "octo-demo/widgets", "GHSA-demo-1")

	assert.Zero(t, sender.count())
}

func TestDefaultPreferences_VulnerabilityReportsAreOn(t *testing.T) {
	t.Parallel()

	assert.True(t, push.DefaultPreferences().VulnerabilityReported)
}
