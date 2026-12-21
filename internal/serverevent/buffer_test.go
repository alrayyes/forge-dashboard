package serverevent_test

import (
	"bytes"
	"context"
	"errors"
	"fmt"
	"log/slog"
	"sync"
	"testing"
	"time"

	"github.com/alrayyes/forge-dashboard/internal/serverevent"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

var errSinkDown = errors.New("sink down")

// sink is a recorder a test steers: it can block, fail or panic.
type sink struct {
	mu      sync.Mutex
	got     []serverevent.Event
	release chan struct{}
	fail    bool
	boom    bool
	// boomMessage is what a boom panics with, when a test cares.
	boomMessage string
}

func (s *sink) Record(_ context.Context, e serverevent.Event) error {
	if s.release != nil {
		<-s.release
	}

	if s.boom {
		if s.boomMessage != "" {
			panic(s.boomMessage)
		}

		panic("recorder blew up")
	}

	if s.fail {
		return errSinkDown
	}

	s.mu.Lock()
	defer s.mu.Unlock()
	s.got = append(s.got, e)

	return nil
}

func (s *sink) events() []serverevent.Event {
	s.mu.Lock()
	defer s.mu.Unlock()

	return append([]serverevent.Event(nil), s.got...)
}

func event(subject string) serverevent.Event {
	return serverevent.Event{Type: serverevent.TypeRequest, Subject: subject}
}

func TestBuffer_KeepsEventsInOrderAndFlushesOnShutdown(t *testing.T) {
	t.Parallel()

	ctx, cancel := context.WithCancel(t.Context())
	inner := &sink{}
	buf := serverevent.NewBuffer(ctx, inner, 8)

	for _, s := range []string{"a", "b", "c"} {
		require.NoError(t, buf.Record(ctx, event(s)))
	}

	cancel()
	<-buf.Done()

	got := inner.events()
	require.Len(t, got, 3)
	assert.Equal(t, "a", got[0].Subject)
	assert.Equal(t, "c", got[2].Subject)
}

func TestBuffer_RecordNeverBlocksWhenTheSinkStalls(t *testing.T) {
	t.Parallel()

	ctx, cancel := context.WithCancel(t.Context())
	inner := &sink{release: make(chan struct{})}
	buf := serverevent.NewBuffer(ctx, inner, 2)

	done := make(chan struct{})

	go func() {
		defer close(done)

		for range 50 {
			_ = buf.Record(ctx, event("x"))
		}
	}()

	select {
	case <-done:
	case <-time.After(5 * time.Second):
		t.Fatal("Record blocked on a stalled sink")
	}

	assert.Positive(t, buf.Dropped(), "what doesn't fit is dropped and counted")

	close(inner.release)
	cancel()
	<-buf.Done()
}

func TestBuffer_ASinkThatFailsOrPanicsDoesNotStopTheDrain(t *testing.T) {
	t.Parallel()

	cases := map[string]*sink{
		"returns an error": {fail: true},
		"panics":           {boom: true},
	}

	for name, inner := range cases {
		t.Run(name, func(t *testing.T) {
			t.Parallel()

			ctx, cancel := context.WithCancel(t.Context())
			buf := serverevent.NewBuffer(ctx, inner, 8)

			require.NoError(t, buf.Record(ctx, event("a")))
			require.NoError(t, buf.Record(ctx, event("b")))

			cancel()

			select {
			case <-buf.Done():
			case <-time.After(5 * time.Second):
				t.Fatal("the drain stopped on a failing sink")
			}
		})
	}
}

// lockedBuffer is a log destination the drain goroutine and the test share.
type lockedBuffer struct {
	mu  sync.Mutex
	buf bytes.Buffer
}

func (l *lockedBuffer) Write(p []byte) (int, error) {
	l.mu.Lock()
	defer l.mu.Unlock()

	n, err := l.buf.Write(p)
	if err != nil {
		return n, fmt.Errorf("write log: %w", err)
	}

	return n, nil
}

func (l *lockedBuffer) String() string {
	l.mu.Lock()
	defer l.mu.Unlock()

	return l.buf.String()
}

// Not parallel: it swaps the default logger.
func TestBuffer_ASinkThatPanics_LogsTheMaskedValueAndTheStack(t *testing.T) {
	logs := &lockedBuffer{}
	previous := slog.Default()
	slog.SetDefault(slog.New(slog.NewTextHandler(logs, nil)))
	t.Cleanup(func() { slog.SetDefault(previous) })

	ctx, cancel := context.WithCancel(t.Context())
	buf := serverevent.NewBuffer(ctx, &sink{boom: true, boomMessage: "recorder blew up: access_token=PANICSECRET"}, 8)

	require.NoError(t, buf.Record(ctx, event("a")))
	cancel()
	<-buf.Done()

	out := logs.String()
	assert.Contains(t, out, "the sink panicked")
	assert.Contains(t, out, "recorder blew up", "the value is said")
	assert.NotContains(t, out, "PANICSECRET", "and masked")
	assert.Contains(t, out, "goroutine", "with the stack that shows where")
	assert.Contains(t, out, "buffer_test.go", "the stack names the sink that panicked")
}
