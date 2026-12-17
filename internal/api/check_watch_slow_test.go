package api_test

import (
	"context"
	"errors"
	"sync"
	"testing"
	"time"

	"github.com/alrayyes/forge-dashboard/internal/api"
	"github.com/alrayyes/forge-dashboard/internal/dashboard"
	"github.com/alrayyes/forge-dashboard/internal/serverevent"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

type slowSink struct {
	mu     sync.Mutex
	events []serverevent.Event
}

func (s *slowSink) Record(_ context.Context, e serverevent.Event) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	s.events = append(s.events, e)

	return nil
}

func (s *slowSink) got() []serverevent.Event {
	s.mu.Lock()
	defer s.mu.Unlock()

	return append([]serverevent.Event(nil), s.events...)
}

// slowWatch drives a watch whose forge read takes took by the watch's clock.
func slowWatch(t *testing.T, took time.Duration) (*api.CheckWatch, *slowSink) {
	t.Helper()
	sink := &slowSink{}
	clock := time.Unix(1000, 0)
	w := api.NewCheckWatch(t.Context(), func(api.CheckSubject) ([]dashboard.Check, error) {
		clock = clock.Add(took)

		return nil, nil
	}, newLists().snapshot)
	w.TimeListings(sink, func() time.Time { return clock })

	return w, sink
}

func TestCheckWatch_ASlowListingIsRecordedWithHowLongTheForgeTook(t *testing.T) {
	t.Parallel()

	w, sink := slowWatch(t, 3*time.Second)
	// One listing at a time, so the fake clock has a single reader.
	w.Set([]api.CheckSubject{watchedPR}, false)
	next(t, w)
	w.Set([]api.CheckSubject{watchedPR, watchedMB}, false)
	next(t, w)

	events := sink.got()
	require.Len(t, events, 2)
	byKind := map[string]serverevent.Event{}
	for _, e := range events {
		assert.Equal(t, serverevent.TypeForgeCall, e.Type)
		assert.Equal(t, serverevent.SeverityWarn, e.Severity)
		assert.Equal(t, "list_checks", e.Subject)
		assert.Equal(t, "slow", e.Code)
		assert.Equal(t, int64(3000), e.DurationMS)
		assert.Equal(t, "github", e.Attrs["forge"])
		assert.Equal(t, "alrayyes/tempus-fugit", e.Attrs["repo"])
		byKind[e.Attrs["kind"]] = e
	}
	assert.Equal(t, "7", byKind["pull_request"].Attrs["number"])
	assert.Contains(t, byKind, "main_branch")
	assert.NotContains(t, byKind["main_branch"].Attrs, "number")
}

func TestCheckWatch_AQuickListingRecordsNothing(t *testing.T) {
	t.Parallel()

	w, sink := slowWatch(t, 200*time.Millisecond)
	w.Set([]api.CheckSubject{watchedPR}, false)
	next(t, w)

	assert.Empty(t, sink.got())
}

// ctxSink drops an event whose context is already cancelled, as a database
// write would.
type ctxSink struct{ slowSink }

func (s *ctxSink) Record(ctx context.Context, e serverevent.Event) error {
	if err := ctx.Err(); err != nil {
		return err //nolint:wrapcheck // a test double: the caller ignores the error
	}

	return s.slowSink.Record(ctx, e)
}

func TestCheckWatch_ASlowListingIsRecordedWhenTheStreamClosesDuringTheRead(t *testing.T) {
	t.Parallel()

	ctx, cancel := context.WithCancel(t.Context())
	sink := &ctxSink{}
	clock := time.Unix(1000, 0)
	w := api.NewCheckWatch(ctx, func(api.CheckSubject) ([]dashboard.Check, error) {
		clock = clock.Add(3 * time.Second)
		cancel()

		return nil, nil
	}, newLists().snapshot)
	w.TimeListings(sink, func() time.Time { return clock })

	w.Set([]api.CheckSubject{watchedPR}, false)

	assert.Eventually(t, func() bool { return len(sink.got()) == 1 }, time.Second, 5*time.Millisecond)
}

func TestCheckWatch_AFailedSlowListingIsRecordedAsFailed(t *testing.T) {
	t.Parallel()

	sink := &slowSink{}
	clock := time.Unix(1000, 0)
	w := api.NewCheckWatch(t.Context(), func(api.CheckSubject) ([]dashboard.Check, error) {
		clock = clock.Add(3 * time.Second)

		return nil, errors.New("forge said no")
	}, newLists().snapshot)
	w.TimeListings(sink, func() time.Time { return clock })

	w.Set([]api.CheckSubject{watchedPR}, false)
	next(t, w)

	events := sink.got()
	require.Len(t, events, 1)
	assert.Equal(t, "failed", events[0].Attrs["outcome"])
}

func TestCheckWatch_ASlowListingWithoutARecorderIsFine(t *testing.T) {
	t.Parallel()

	clock := time.Unix(1000, 0)
	w := api.NewCheckWatch(t.Context(), func(api.CheckSubject) ([]dashboard.Check, error) {
		clock = clock.Add(3 * time.Second)

		return nil, nil
	}, newLists().snapshot)
	w.TimeListings(nil, func() time.Time { return clock })

	w.Set([]api.CheckSubject{watchedPR}, false)

	assert.NotPanics(t, func() { next(t, w) })
}
