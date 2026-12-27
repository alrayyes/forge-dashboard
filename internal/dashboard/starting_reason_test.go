package dashboard_test

import (
	"testing"
	"time"

	"github.com/alrayyes/forge-dashboard/internal/dashboard"
	"github.com/stretchr/testify/assert"
)

// A page words a forge it has not heard from by why it has not: the server
// started, or it is reading the forge again while it keeps running.
func TestStartingReason(t *testing.T) {
	t.Parallel()

	held := func() dashboard.Source {
		s := &holdFetch{release: make(chan struct{})}
		t.Cleanup(func() { close(s.release) })

		return s
	}
	service := func() *dashboard.Service {
		m := dashboard.NewService(time.Hour)
		t.Cleanup(m.Stop)
		m.SetSnapshotCache(savedByAFirstRun(t))

		return m
	}
	reason := func(m *dashboard.Service) dashboard.StartingReason {
		h := health(m.Get(), dashboard.ForgeGitHub)
		assert.True(t, h.Starting)

		return h.StartingReason
	}

	t.Run("read at boot", func(t *testing.T) {
		t.Parallel()
		m := service()

		m.StartAtBoot(t.Context(), []dashboard.Source{held()})

		assert.Equal(t, dashboard.StartingServerStart, reason(m))
	})

	t.Run("built by the first request after a start", func(t *testing.T) {
		t.Parallel()
		m := service()

		m.EnsureIfAbsent(t.Context(), []dashboard.Source{held()})

		assert.Equal(t, dashboard.StartingServerStart, reason(m))
	})

	t.Run("rebuilt while the server runs", func(t *testing.T) {
		t.Parallel()
		m := service()
		m.StartAtBoot(t.Context(), []dashboard.Source{held()})

		m.Ensure(t.Context(), []dashboard.Source{held()})

		assert.Equal(t, dashboard.StartingReconnect, reason(m))
	})

	t.Run("rebuilt from a load while the server runs", func(t *testing.T) {
		t.Parallel()
		m := service()

		m.EnsureFrom(t.Context(), func() ([]dashboard.Source, bool) { return []dashboard.Source{held()}, true })

		assert.Equal(t, dashboard.StartingReconnect, reason(m))
	})

	t.Run("gone once the forge answers", func(t *testing.T) {
		t.Parallel()
		agg := dashboard.NewAggregator(
			[]dashboard.Source{&flakySource{forge: dashboard.ForgeGitHub, prs: []int{1}}},
			dashboard.WithSnapshotCache(savedByAFirstRun(t)), dashboard.WithReconnect(),
		)

		agg.Refresh(t.Context())

		assert.Empty(t, health(agg.Get(), dashboard.ForgeGitHub).StartingReason)
	})
}
