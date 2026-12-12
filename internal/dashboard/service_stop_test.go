package dashboard_test

import (
	"context"
	"testing"
	"time"

	"github.com/alrayyes/forge-dashboard/internal/dashboard"
	"github.com/stretchr/testify/require"
)

type oneRepoSource struct{}

func (oneRepoSource) Forge() dashboard.Forge { return dashboard.ForgeForgejo }

func (oneRepoSource) Fetch(context.Context) dashboard.Result {
	return dashboard.Result{
		Health: dashboard.ForgeHealth{Forge: dashboard.ForgeForgejo, Reachable: true},
		Repos:  []dashboard.Repo{{Forge: dashboard.ForgeForgejo, FullName: "o/a"}},
	}
}

// heldSaveCache holds each save until release is closed, so a test can stop the
// Service while a write is running.
type heldSaveCache struct {
	memSnapshotCache
	entered chan struct{}
	release chan struct{}
}

func (c *heldSaveCache) SaveSnapshotChanges(context.Context, dashboard.Forge, string, []dashboard.CachedRepo, []string, time.Time) error {
	c.entered <- struct{}{}
	<-c.release

	return nil
}

func TestService_StopWaitsForAWriteStillRunning(t *testing.T) {
	t.Parallel()
	cache := &heldSaveCache{entered: make(chan struct{}, 8), release: make(chan struct{})}
	svc := dashboard.NewService(time.Hour)
	svc.SetSnapshotCache(cache)
	svc.Ensure(t.Context(), []dashboard.Source{oneRepoSource{}})
	<-cache.entered

	stopped := make(chan struct{})
	go func() {
		svc.Stop()
		close(stopped)
	}()

	select {
	case <-stopped:
		t.Error("Stop returned while a save was still running")
	case <-time.After(100 * time.Millisecond):
	}
	close(cache.release)
	select {
	case <-stopped:
	case <-time.After(5 * time.Second):
		require.Fail(t, "Stop never returned")
	}
}
