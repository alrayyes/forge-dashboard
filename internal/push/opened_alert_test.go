package push_test

import (
	"testing"

	"github.com/alrayyes/forge-dashboard/internal/dashboard"
	"github.com/alrayyes/forge-dashboard/internal/push"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

func openedAlert(kind dashboard.SecurityAlertKind) dashboard.SecurityAlert {
	a := securityAlert()
	a.Kind, a.Number, a.Severity = kind, 4, ""

	return a
}

func TestService_ALeakedSecretNoticeSaysASecretWasFoundAndNoMore(t *testing.T) {
	t.Parallel()
	svc, sender := alertService(t)

	svc.SecurityAlert(t.Context(), openedAlert(dashboard.SecurityAlertSecret))

	require.Equal(t, 1, sender.count())
	assert.Equal(t, push.Payload{
		Title: "octo-demo/widgets: a new security alert", Body: "A secret was found",
		Tag: "alert:secret:github:octo-demo/widgets", URL: "/?open=alerts&repo=github%3Aocto-demo%2Fwidgets",
	}, sender.sent[0].payload)
}

func TestService_ACodeScanningNoticeNamesTheRepo(t *testing.T) {
	t.Parallel()
	svc, sender := alertService(t)

	svc.SecurityAlert(t.Context(), openedAlert(dashboard.SecurityAlertCodeScanning))

	require.Equal(t, 1, sender.count())
	got := sender.sent[0].payload
	assert.Equal(t, "octo-demo/widgets: a new security alert", got.Title)
	assert.Equal(t, "Open Forge Board to see it", got.Body)
	// Its own tag, so it does not replace a leaked secret's notice.
	assert.Equal(t, "alert:codeScanning:github:octo-demo/widgets", got.Tag)
}

func TestService_SecurityAlertsTurnedOffSendNoSecretOrCodeScanningNotice(t *testing.T) {
	t.Parallel()
	svc, sender := alertService(t)
	prefs := push.DefaultPreferences()
	prefs.SecurityAlert = false
	require.NoError(t, svc.SetPreferences(t.Context(), prefs))

	svc.SecurityAlert(t.Context(), openedAlert(dashboard.SecurityAlertSecret))
	svc.SecurityAlert(t.Context(), openedAlert(dashboard.SecurityAlertCodeScanning))

	assert.Zero(t, sender.count())
}
