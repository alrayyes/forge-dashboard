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

func TestWaitingWatch_AsksForTheAccessReadOnlyWhileItsSwitchIsOn(t *testing.T) {
	t.Parallel()
	asked := 0
	src := &watchedRunners{forge: dashboard.ForgeForgejo}
	w := newWatched(t, dashboard.ForgeForgejo, src, func(d *api.Deps) {
		d.ReadAccess = func(context.Context) { asked++ }
	})

	w.check(t, 1)
	assert.Equal(t, 1, asked)

	p := push.DefaultPreferences()
	p.AccessChanged = false
	require.NoError(t, w.push.SetPreferences(t.Context(), p))
	w.check(t, 1)

	assert.Equal(t, 1, asked)
}
