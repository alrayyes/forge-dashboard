package push_test

import (
	"testing"
	"time"

	"github.com/alrayyes/forge-dashboard/internal/dashboard"
	"github.com/alrayyes/forge-dashboard/internal/push"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

func securityAlert() dashboard.SecurityAlert {
	return dashboard.SecurityAlert{
		At: time.Date(2026, 12, 23, 9, 0, 0, 0, time.UTC), Forge: dashboard.ForgeGitHub,
		Repo: "octo-demo/widgets", New: 1, Severity: dashboard.SeverityHigh,
	}
}

func alertService(t *testing.T) (*push.Service, *fakeSender) {
	t.Helper()
	svc, _, sender := newService(t)
	require.NoError(t, svc.Subscribe(t.Context(), phone))

	return svc, sender
}

func TestService_ANewSecurityAlertNamesTheRepoAndTheSeverity(t *testing.T) {
	t.Parallel()
	svc, sender := alertService(t)

	svc.SecurityAlert(t.Context(), securityAlert())

	require.Equal(t, 1, sender.count())
	got := sender.sent[0].payload
	assert.Equal(t, "octo-demo/widgets: a new security alert", got.Title)
	assert.Equal(t, "High severity", got.Body)
	assert.Equal(t, "alert:github:octo-demo/widgets", got.Tag)
	// The Branches page's own filter, which only reads a forge and a name.
	assert.Equal(t, "/?open=alerts&repo=github%3Aocto-demo%2Fwidgets", got.URL)
}

func TestService_ANewSecurityAlertOfUnknownSeveritySaysNothingOfIt(t *testing.T) {
	t.Parallel()
	svc, sender := alertService(t)
	a := securityAlert()
	a.Severity = ""

	svc.SecurityAlert(t.Context(), a)

	require.Equal(t, 1, sender.count())
	assert.Equal(t, "Open Forge Board to see it", sender.sent[0].payload.Body)
}

// The severity comes off a forge. Only the four levels it uses reach a lock
// screen, so a value of any other shape can't carry text onto it.
func TestService_ASeverityOutsideTheFourLevelsIsLeftOut(t *testing.T) {
	t.Parallel()
	svc, sender := alertService(t)
	a := securityAlert()
	a.Severity = "see https://example.test/steal"

	svc.SecurityAlert(t.Context(), a)

	require.Equal(t, 1, sender.count())
	got := sender.sent[0].payload
	assert.Equal(t, "Open Forge Board to see it", got.Body)
	assert.NotContains(t, got.Title, "example.test")
}

func TestService_EachSeverityReadsAsAWord(t *testing.T) {
	t.Parallel()
	for sev, word := range map[dashboard.AdvisorySeverity]string{
		dashboard.SeverityLow: "Low severity", dashboard.SeverityMedium: "Medium severity",
		dashboard.SeverityHigh: "High severity", dashboard.SeverityCritical: "Critical severity",
	} {
		t.Run(string(sev), func(t *testing.T) {
			t.Parallel()
			svc, sender := alertService(t)
			a := securityAlert()
			a.Severity = sev

			svc.SecurityAlert(t.Context(), a)

			require.Equal(t, 1, sender.count())
			assert.Equal(t, word, sender.sent[0].payload.Body)
		})
	}
}

func TestService_SeveralNewSecurityAlertsAreOneNoticeWithTheirNumber(t *testing.T) {
	t.Parallel()
	svc, sender := alertService(t)
	a := securityAlert()
	a.New = 2

	svc.SecurityAlert(t.Context(), a)

	require.Equal(t, 1, sender.count())
	got := sender.sent[0].payload
	assert.Equal(t, "octo-demo/widgets: 2 new security alerts", got.Title)
	assert.Equal(t, "The worst is high", got.Body)
}

func TestService_SeveralNewSecurityAlertsOfUnknownSeverityNameNone(t *testing.T) {
	t.Parallel()
	svc, sender := alertService(t)
	a := securityAlert()
	a.New, a.Severity = 2, ""

	svc.SecurityAlert(t.Context(), a)

	require.Equal(t, 1, sender.count())
	assert.Equal(t, "Open Forge Board to see it", sender.sent[0].payload.Body)
}

func TestService_ASecurityAlertKindTurnedOffSendsNothing(t *testing.T) {
	t.Parallel()
	svc, sender := alertService(t)
	prefs := push.DefaultPreferences()
	prefs.SecurityAlert = false
	require.NoError(t, svc.SetPreferences(t.Context(), prefs))

	svc.SecurityAlert(t.Context(), securityAlert())

	assert.Zero(t, sender.count())
}

// A second alert on the same repository replaces the first on the phone.
func TestService_TheNoticesOfOneRepositoryShareATagAndDifferFromAnotherForge(t *testing.T) {
	t.Parallel()
	svc, sender := alertService(t)
	a := securityAlert()
	svc.SecurityAlert(t.Context(), a)
	a.Forge = dashboard.ForgeForgejo
	svc.SecurityAlert(t.Context(), a)

	require.Equal(t, 2, sender.count())
	assert.Equal(t, "alert:forgejo:octo-demo/widgets", sender.sent[1].payload.Tag)
}
