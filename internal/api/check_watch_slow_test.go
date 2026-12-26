package api_test

import (
	"context"
	"fmt"
	"sync"
	"testing"
	"testing/synctest"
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

	w, sink := slowWatch(t, 12*time.Second)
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
		assert.Equal(t, int64(12000), e.DurationMS)
		assert.Equal(t, "github", e.Attrs["forge"])
		assert.Equal(t, "alrayyes/tempus-fugit", e.Attrs["repo"])
		byKind[e.Attrs["kind"]] = e
	}
	assert.Equal(t, "7", byKind["pull_request"].Attrs["number"])
	assert.Contains(t, byKind, "main_branch")
	assert.NotContains(t, byKind["main_branch"].Attrs, "number")
}

// A listing takes seconds as a matter of course, so only one far past the
// usual is worth a warning (#8698).
func TestCheckWatch_OnlyAListingOfTenSecondsOrMoreIsRecorded(t *testing.T) {
	t.Parallel()

	for _, tt := range []struct {
		took time.Duration
		want int
	}{
		{took: 200 * time.Millisecond},
		{took: 7 * time.Second},
		{took: 10*time.Second - time.Millisecond},
		{took: 10 * time.Second, want: 1},
	} {
		t.Run(tt.took.String(), func(t *testing.T) {
			t.Parallel()

			w, sink := slowWatch(t, tt.took)
			w.Set([]api.CheckSubject{watchedPR}, false)
			next(t, w)

			assert.Len(t, sink.got(), tt.want)
		})
	}
}

// droppingSink keeps an event only when its context is still live, as a
// recorder that writes to the database does.
type droppingSink struct{ slowSink }

func (s *droppingSink) Record(ctx context.Context, e serverevent.Event) error {
	if ctx.Err() != nil {
		return fmt.Errorf("record: %w", ctx.Err())
	}

	return s.slowSink.Record(ctx, e)
}

func TestCheckWatch_ASlowListingIsRecordedWhenTheStreamClosesDuringTheRead(t *testing.T) {
	t.Parallel()

	ctx, cancel := context.WithCancel(t.Context())
	defer cancel()
	sink := &droppingSink{}
	clock := time.Unix(1000, 0)
	w := api.NewCheckWatch(ctx, func(api.CheckSubject) ([]dashboard.Check, error) {
		clock = clock.Add(12 * time.Second)
		cancel()

		return nil, context.Canceled
	}, newLists().snapshot)
	w.TimeListings(sink, func() time.Time { return clock })

	w.Set([]api.CheckSubject{watchedPR}, false)

	require.Eventually(t, func() bool { return len(sink.got()) == 1 }, pollBudget, 5*time.Millisecond)
	e := sink.got()[0]
	assert.Equal(t, "failed", e.Attrs["outcome"])
	assert.Equal(t, int64(12000), e.DurationMS)
}

func TestCheckWatch_ASlowListingWithoutARecorderIsFine(t *testing.T) {
	t.Parallel()

	clock := time.Unix(1000, 0)
	w := api.NewCheckWatch(t.Context(), func(api.CheckSubject) ([]dashboard.Check, error) {
		clock = clock.Add(12 * time.Second)

		return nil, nil
	}, newLists().snapshot)
	w.TimeListings(nil, func() time.Time { return clock })

	w.Set([]api.CheckSubject{watchedPR}, false)

	assert.NotPanics(t, func() { next(t, w) })
}

func TestCheckWatch_PagesSharingOneSlowListingRecordItOnce(t *testing.T) {
	t.Parallel()

	synctest.Test(t, func(t *testing.T) {
		sink := &slowSink{}
		watches := api.NewCheckWatches()
		read := func(context.Context, api.CheckSubject) ([]dashboard.Check, error) {
			time.Sleep(12 * time.Second)

			return nil, nil
		}
		for range 2 {
			w := api.NewCheckWatch(t.Context(), nil, newLists().snapshot)
			w.TimeListings(sink, time.Now)
			fetch := watches.Fetcher(w, read)
			go func() { _, _ = fetch(t.Context(), watchedPR, "sig", false) }()
		}
		synctest.Wait()
		time.Sleep(13 * time.Second)
		synctest.Wait()

		assert.Len(t, sink.got(), 1)
	})
}
