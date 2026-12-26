package push_test

import (
	"testing"

	"github.com/alrayyes/forge-dashboard/internal/dashboard"
	"github.com/alrayyes/forge-dashboard/internal/push"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

func TestService_AFailedScheduledRunNamesTheRepoAndOpensIt(t *testing.T) {
	t.Parallel()
	svc, sender := alertService(t)

	svc.ScheduledRunFailed(t.Context(), dashboard.ScheduledRun{Forge: dashboard.ForgeGitHub, Repo: "octo-demo/widgets", Workflow: "nightly.yml"})

	require.Equal(t, 1, sender.count())
	got := sender.sent[0].payload
	assert.Equal(t, "octo-demo/widgets: a scheduled run failed", got.Title)
	assert.Equal(t, "Open Forge Board to see it", got.Body)
	assert.Equal(t, "scheduled:github:octo-demo/widgets:nightly.yml", got.Tag)
	assert.Equal(t, "/?repo=github%3Aocto-demo%2Fwidgets", got.URL)
}

func TestService_TheScheduledRunKindTurnedOffSendsNothing(t *testing.T) {
	t.Parallel()
	svc, sender := alertService(t)
	p := push.DefaultPreferences()
	p.ScheduledRunFailed = false
	require.NoError(t, svc.SetPreferences(t.Context(), p))

	svc.ScheduledRunFailed(t.Context(), dashboard.ScheduledRun{Forge: dashboard.ForgeGitHub, Repo: "octo-demo/widgets", Workflow: "nightly.yml"})

	assert.Zero(t, sender.count())
}

func TestDefaultPreferences_AFailedScheduledRunIsOn(t *testing.T) {
	t.Parallel()

	assert.True(t, push.DefaultPreferences().ScheduledRunFailed)
}
