package dashboard_test

import (
	"context"
	"testing"
	"time"

	"github.com/alrayyes/forge-dashboard/internal/dashboard"
	"github.com/stretchr/testify/assert"
)

// holdFetch blocks Fetch until release closes, so the first refresh stays open.
type holdFetch struct{ release chan struct{} }

func (s *holdFetch) Fetch(ctx context.Context) dashboard.Result {
	select {
	case <-s.release:
	case <-ctx.Done():
	}

	return dashboard.Result{Health: dashboard.ForgeHealth{Forge: dashboard.ForgeGitHub}}
}

func (s *holdFetch) Forge() dashboard.Forge { return dashboard.ForgeGitHub }

func TestFirstLiveReadSettled_NothingConnected_IsSettled(t *testing.T) {
	t.Parallel()

	m := dashboard.NewService(time.Hour)
	t.Cleanup(m.Stop)

	assert.True(t, m.FirstLiveReadSettled())
}

// A forge connected after boot starts the first Aggregator. The page was told
// ready already, so it must not be told starting again.
func TestFirstLiveReadSettled_OnceSettled_StaysSettledWhenAForgeIsConnected(t *testing.T) {
	t.Parallel()

	m := dashboard.NewService(time.Hour)
	t.Cleanup(m.Stop)
	src := &holdFetch{release: make(chan struct{})}
	t.Cleanup(func() { close(src.release) })
	assert.True(t, m.FirstLiveReadSettled())

	m.Ensure(t.Context(), []dashboard.Source{src})

	assert.True(t, m.FirstLiveReadSettled(), "the first read is still running, but the answer was ready")
}

func TestFirstLiveReadSettled_AfterReset_WaitsForTheFirstReadAgain(t *testing.T) {
	t.Parallel()

	m := dashboard.NewService(time.Hour)
	t.Cleanup(m.Stop)
	src := &holdFetch{release: make(chan struct{})}
	t.Cleanup(func() { close(src.release) })
	assert.True(t, m.FirstLiveReadSettled())

	m.Reset()
	m.Ensure(t.Context(), []dashboard.Source{src})

	assert.False(t, m.FirstLiveReadSettled())
}

func TestFirstLiveReadSettled_WhileTheFirstReadRuns_IsNotSettled(t *testing.T) {
	t.Parallel()

	m := dashboard.NewService(time.Hour)
	t.Cleanup(m.Stop)
	src := &holdFetch{release: make(chan struct{})}
	t.Cleanup(func() { close(src.release) })

	m.Ensure(t.Context(), []dashboard.Source{src})

	assert.False(t, m.FirstLiveReadSettled())
}
