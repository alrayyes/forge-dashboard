package dashboard_test

import (
	"testing"

	"github.com/alrayyes/forge-dashboard/internal/dashboard"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

func secretDelivery(opened *dashboard.OpenedAlert) dashboard.RepoChange {
	return dashboard.RepoChange{
		Forge: dashboard.ForgeGitHub, Repo: "o/r", Opened: opened,
		Facts: []dashboard.Fact{{Kind: dashboard.FactSecretAlert, Forge: dashboard.ForgeGitHub, Repo: "o/r", Number: 4}},
	}
}

// A delivery that opens an alert the board reads live is recorded from the
// delivery itself, with no fetch (#8595).
func TestAggregator_Delivered_AnOpenedAlertIsRecorded(t *testing.T) {
	t.Parallel()
	log := &securityAlertLog{}
	agg := dashboard.NewAggregator(nil, dashboard.WithSecurityAlertRecorder(log))

	moved := agg.Delivered(secretDelivery(&dashboard.OpenedAlert{Kind: dashboard.SecurityAlertSecret, Number: 4}))

	assert.False(t, moved)
	got := log.alerts()
	require.Len(t, got, 1)
	assert.False(t, got[0].At.IsZero())
	assert.Equal(t, dashboard.SecurityAlertSecret, got[0].Kind)
	assert.Equal(t, 4, got[0].Number)
	assert.Equal(t, 1, got[0].New)
	assert.Equal(t, "o/r", got[0].Repo)
	assert.Equal(t, dashboard.ForgeGitHub, got[0].Forge)
}

func TestAggregator_Delivered_AnAlertThatOpenedNothingIsNotRecorded(t *testing.T) {
	t.Parallel()
	log := &securityAlertLog{}
	agg := dashboard.NewAggregator(nil, dashboard.WithSecurityAlertRecorder(log))

	agg.Delivered(secretDelivery(nil))

	assert.Empty(t, log.alerts())
}

func TestAggregator_Delivered_AnOpenedAlertWithNoRecorderIsIgnored(t *testing.T) {
	t.Parallel()
	agg := dashboard.NewAggregator(nil)

	assert.NotPanics(t, func() {
		agg.Delivered(secretDelivery(&dashboard.OpenedAlert{Kind: dashboard.SecurityAlertSecret, Number: 4}))
	})
}
