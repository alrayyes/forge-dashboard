package dashboard

import (
	"context"
	"fmt"
	"testing"
	"time"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

type gatedCache struct{ entered, release chan struct{} }

func (gatedCache) LoadSnapshotRepos(context.Context, Forge, string) ([]CachedRepo, error) {
	return nil, nil
}

func (gatedCache) LoadSnapshotRead(context.Context, Forge, string) (time.Time, error) {
	return time.Time{}, nil
}

func (c gatedCache) SaveSnapshotChanges(context.Context, Forge, string, []CachedRepo, []string, time.Time) error {
	c.entered <- struct{}{}
	<-c.release

	return nil
}

type emptySource struct{}

func (emptySource) Forge() Forge { return ForgeForgejo }

func (emptySource) Fetch(context.Context) Result {
	return Result{Health: ForgeHealth{Forge: ForgeForgejo, Reachable: true}}
}

// A request starts a refresh on a goroutine of its own, which Stop has to wait
// for too.
func TestAggregator_ARefreshAnyoneStartsIsCountedUntilItsSaveEnds(t *testing.T) {
	t.Parallel()
	cache := gatedCache{entered: make(chan struct{}, 1), release: make(chan struct{})}
	a := NewAggregator([]Source{emptySource{}}, WithSnapshotCache(cache))
	done := make(chan struct{})
	go func() {
		a.Refresh(context.Background())
		close(done)
	}()
	<-cache.entered

	assert.NotNil(t, a.work.busy())
	close(cache.release)
	<-done
}

func TestDebouncer_ACallThatCameDueIsCountedWhileItRuns(t *testing.T) {
	t.Parallel()
	var w work
	var due func()
	d := newDebouncer(context.Background(), time.Now, func(_ time.Duration, f func()) func() bool {
		due = f

		return func() bool { return true }
	}, 0, 0, 0)
	d.enter = w.enter
	ran := false
	require.True(t, d.Submit(context.Background(), "k", func() {
		ran = true
		assert.NotNil(t, w.busy())
	}))

	due()

	assert.True(t, ran)
	assert.Nil(t, w.busy())
}

func TestDebouncer_NothingRunsOnceTheWorkIsStopped(t *testing.T) {
	t.Parallel()
	var w work
	var due func()
	d := newDebouncer(context.Background(), time.Now, func(_ time.Duration, f func()) func() bool {
		due = f

		return func() bool { return true }
	}, 0, 0, 0)
	d.enter = w.enter
	require.True(t, d.Submit(context.Background(), "k", func() { t.Error("ran after stop") }))

	w.stop()
	due()
}

func TestWork_StopCancelsWhatIsBoundToItAndClosingAloneDoesNot(t *testing.T) {
	t.Parallel()
	var w work
	ctx, cancel := context.WithCancel(context.Background())
	defer cancel()
	release := w.cancelOnStop(cancel)
	defer release()

	w.close()
	require.NoError(t, ctx.Err())
	_, ok := w.enter()
	assert.False(t, ok)

	w.stop()
	select {
	case <-ctx.Done():
	case <-time.After(5 * time.Second):
		t.Fatal("stop did not cancel the bound work")
	}
}

type silentRefresher struct {
	emptySource
	entered chan struct{}
}

func (s silentRefresher) FetchRepo(ctx context.Context, _, _, _ string) ([]PullRequest, []Issue, error) {
	s.entered <- struct{}{}
	<-ctx.Done()

	return nil, nil, fmt.Errorf("fetch: %w", ctx.Err())
}

// A reread after a write runs on a context no request cancels, and a shutdown
// must not sit out its timeout.
func TestAggregator_StoppingCancelsARepoRefreshInFlight(t *testing.T) {
	t.Parallel()
	src := silentRefresher{entered: make(chan struct{}, 1)}
	a := NewAggregator([]Source{src})
	done := make(chan struct{})
	go func() {
		a.RefreshRepo(context.Background(), ForgeForgejo, "o", "a", "o/a")
		close(done)
	}()
	<-src.entered

	a.work.stop()

	select {
	case <-done:
	case <-time.After(5 * time.Second):
		t.Fatal("the refresh outlived the stop")
	}
}
