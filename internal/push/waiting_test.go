package push_test

import (
	"testing"

	"github.com/alrayyes/forge-dashboard/internal/dashboard"
	"github.com/alrayyes/forge-dashboard/internal/push"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

func TestService_AnOfflineRunnerNamesTheRepoAndOpensItsLine(t *testing.T) {
	t.Parallel()
	svc, sender := alertService(t)

	svc.RunnerOffline(t.Context(), dashboard.ForgeGitHub, "octo-demo/widgets", "7")

	require.Equal(t, 1, sender.count())
	got := sender.sent[0].payload
	assert.Equal(t, "octo-demo/widgets: a self-hosted runner went offline", got.Title)
	assert.Equal(t, "Open Forge Board to see it", got.Body)
	assert.Equal(t, "runner:github:octo-demo/widgets:7", got.Tag)
	assert.Equal(t, "/needs-you.html?line=runner%3Agithub%3Aocto-demo%2Fwidgets%3A7", got.URL)
}

func TestService_AFailedPushMirrorNamesTheRepoAndOpensItsLine(t *testing.T) {
	t.Parallel()
	svc, sender := alertService(t)

	svc.MirrorFailed(t.Context(), dashboard.ForgeForgejo, "octo-demo/widgets", "m1")

	require.Equal(t, 1, sender.count())
	got := sender.sent[0].payload
	assert.Equal(t, "octo-demo/widgets: a push mirror started failing", got.Title)
	assert.Equal(t, "Open Forge Board to see it", got.Body)
	assert.Equal(t, "mirror:forgejo:octo-demo/widgets:m1", got.Tag)
	assert.Equal(t, "/needs-you.html?line=mirror%3Aforgejo%3Aocto-demo%2Fwidgets%3Am1", got.URL)
}

func TestService_TheRunnerAndMirrorKindsTurnedOffSendNothing(t *testing.T) {
	t.Parallel()
	svc, sender := alertService(t)
	p := push.DefaultPreferences()
	p.RunnerOffline, p.MirrorFailed = false, false
	require.NoError(t, svc.SetPreferences(t.Context(), p))

	svc.RunnerOffline(t.Context(), dashboard.ForgeGitHub, "octo-demo/widgets", "7")
	svc.MirrorFailed(t.Context(), dashboard.ForgeForgejo, "octo-demo/widgets", "m1")

	assert.Zero(t, sender.count())
}

func TestDefaultPreferences_RunnersAndMirrorsAreOn(t *testing.T) {
	t.Parallel()

	assert.True(t, push.DefaultPreferences().RunnerOffline)
	assert.True(t, push.DefaultPreferences().MirrorFailed)
}

func TestService_ListeningNeedsADevice(t *testing.T) {
	t.Parallel()
	svc, _, _ := newService(t)

	_, before, err := svc.Listening(t.Context())
	require.NoError(t, err)
	require.NoError(t, svc.Subscribe(t.Context(), phone))
	prefs, after, err := svc.Listening(t.Context())
	require.NoError(t, err)

	assert.False(t, before)
	assert.True(t, after)
	assert.Equal(t, push.DefaultPreferences(), prefs)
}
