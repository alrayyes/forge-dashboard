package api_test

import (
	"context"
	"testing"

	"github.com/alrayyes/forge-dashboard/internal/api"
	"github.com/alrayyes/forge-dashboard/internal/dashboard"
	"github.com/alrayyes/forge-dashboard/internal/push"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

// newWatchedAccess counts the access reads asked for, and has one baseline.
func newWatchedAccess(t *testing.T) (watched, *int) {
	t.Helper()
	asked := new(int)
	src := &watchedRunners{forge: dashboard.ForgeForgejo}
	w := newWatched(t, dashboard.ForgeForgejo, src, func(d *api.Deps) {
		d.ReadAccess = func(context.Context) { *asked++ }
	})
	require.NoError(t, w.store.SaveAccessBaseline(t.Context(), dashboard.ForgeForgejo, "o/r", dashboard.AccessBaseline{}))

	return w, asked
}

// announces reports whether a change found by the next read would be told.
func announces(t *testing.T, w watched, id string) bool {
	t.Helper()
	told := false
	w.store.OnAccessChange(func(dashboard.AccessChange) { told = true })
	require.NoError(t, w.store.RecordAccessChange(t.Context(), dashboard.AccessChange{
		ID: id, Forge: dashboard.ForgeForgejo, Repo: "o/r", Kind: dashboard.AccessDeployKey,
	}))

	return told
}

func TestWaitingWatch_AsksForTheAccessReadWhileItsSwitchIsOnAndADeviceListens(t *testing.T) {
	t.Parallel()
	w, asked := newWatchedAccess(t)

	w.check(t, 1)

	assert.Equal(t, 1, *asked)
	assert.True(t, announces(t, w, "k"))
}

func TestWaitingWatch_WithTheAccessSwitchOffNothingIsReadAndTheNextReadIsQuiet(t *testing.T) {
	t.Parallel()
	w, asked := newWatchedAccess(t)
	p := push.DefaultPreferences()
	p.AccessChanged = false
	require.NoError(t, w.push.SetPreferences(t.Context(), p))

	w.check(t, 1)

	assert.Zero(t, *asked)
	assert.False(t, announces(t, w, "k"))
}

func TestWaitingWatch_WithNoDeviceNoAccessIsReadAndTheNextReadIsQuiet(t *testing.T) {
	t.Parallel()
	w, asked := newWatchedAccess(t)
	require.NoError(t, w.push.Unsubscribe(t.Context(), "https://push.example/phone"))

	w.check(t, 1)

	assert.Zero(t, *asked)
	assert.False(t, announces(t, w, "k"))
}
