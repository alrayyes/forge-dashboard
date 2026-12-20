package dashboard_test

import (
	"context"
	"testing"
	"time"

	"github.com/alrayyes/forge-dashboard/internal/dashboard"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

// hookedRowSource runs during on every release read, then says it happened.
type hookedRowSource struct {
	*storedRowSource

	during func()
	done   chan struct{}
}

func (s *hookedRowSource) ListReleases(context.Context, string, string) ([]dashboard.PublishedRelease, error) {
	if s.during != nil {
		s.during()
	}
	s.done <- struct{}{}

	return s.releases, nil
}

func hookedRowFixture(t *testing.T) (*dashboard.Aggregator, *hookedRowSource, *memoryReleases) {
	t.Helper()

	_, rows, store := storedRowFixture(t, publishedAt(time.January, "v1", false))
	source := &hookedRowSource{storedRowSource: rows, done: make(chan struct{}, 8)}
	agg := dashboard.NewAggregator([]dashboard.Source{source})
	agg.Refresh(t.Context())

	return agg, source, store
}

func awaitRead(t *testing.T, source *hookedRowSource) {
	t.Helper()

	select {
	case <-source.done:
	case <-time.After(10 * time.Second):
		t.Fatal("the releases were not read")
	}
}

func TestRunReleaseBackfill_ReadsAgainAsSoonAsAFullCatchUpEnds(t *testing.T) {
	t.Parallel()

	agg, source, store := hookedRowFixture(t)
	ctx, cancel := context.WithCancel(t.Context())
	stopped := make(chan struct{})
	go func() {
		defer close(stopped)
		agg.RunReleaseBackfill(ctx, store, time.Hour)
	}()
	t.Cleanup(func() {
		cancel()
		<-stopped
	})
	awaitRead(t, source)

	agg.Refresh(context.WithoutCancel(t.Context()))

	awaitRead(t, source)
}

func TestBackfillReleases_ACatchUpDuringAReadAsksForAnother(t *testing.T) {
	t.Parallel()

	agg, source, store := hookedRowFixture(t)
	source.during = func() {
		source.during = nil
		agg.Refresh(context.WithoutCancel(t.Context()))
	}
	agg.BackfillReleases(t.Context(), store)

	agg.BackfillReleases(t.Context(), store)

	require.Len(t, source.done, 2)
	assert.Equal(t, "v1", latestOnRow(t, agg).Tag)
}
