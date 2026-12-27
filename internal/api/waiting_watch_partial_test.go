package api_test

import (
	"context"
	"sync/atomic"
	"testing"

	"github.com/alrayyes/forge-dashboard/internal/dashboard"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

// failingInstallation is watchedRunners whose installation can fail a read, so
// its repository is missing from that pass.
type failingInstallation struct {
	*watchedRunners

	failing atomic.Bool
}

func (f *failingInstallation) Fetch(ctx context.Context) dashboard.Result {
	res := f.watchedRunners.Fetch(ctx)
	if f.failing.Load() {
		res.Repos = nil
		res.Health.FailedInstallations = []dashboard.FailedInstallation{{InstallationID: 1}}
	}

	return res
}

func TestWaitingWatch_ARunnerGoingOfflineWhileItsInstallationFailsIsToldOnceItRecovers(t *testing.T) {
	t.Parallel()
	src := &failingInstallation{watchedRunners: &watchedRunners{forge: dashboard.ForgeGitHub}}
	w := newWatched(t, dashboard.ForgeGitHub, src)
	read := func(failing bool) {
		src.failing.Store(failing)
		require.True(t, w.deps.Service.RefreshNow(t.Context()))
	}
	w.check(t, 1)

	read(true)
	src.set(nil, "7")
	w.check(t, 2)
	read(false)
	w.check(t, 4)

	assert.Equal(t, []string{runnerTitle}, w.sender.sent())
}
