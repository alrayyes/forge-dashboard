package serverevent

import (
	"context"
	"errors"
	"fmt"
	"log/slog"
	"runtime/debug"
	"sync/atomic"
	"time"

	"github.com/alrayyes/forge-dashboard/internal/logmask"
)

// Sink is where a Buffer hands the events it kept.
type Sink interface {
	Record(ctx context.Context, e Event) error
}

var errSinkPanicked = errors.New("the sink panicked")

// writeTimeout bounds one write, so a locked database holds the drain for a
// few seconds, never for good.
const writeTimeout = 5 * time.Second

// warnEvery is how often a failing sink is mentioned in the log.
const warnEvery = time.Minute

// Buffer takes events from the code that serves requests and writes them from
// one goroutine of its own, so recording never waits on the database. When
// the buffer is full an event is dropped and counted, because the work being
// recorded matters more than its record.
type Buffer struct {
	sink    Sink
	events  chan Event
	done    chan struct{}
	dropped atomic.Uint64
}

// NewBuffer starts the drain. It runs until ctx ends, then writes what is
// left and closes Done.
func NewBuffer(ctx context.Context, sink Sink, size int) *Buffer {
	b := &Buffer{sink: sink, events: make(chan Event, max(size, 1)), done: make(chan struct{})}

	go b.drain(ctx)

	return b
}

// Record keeps the event for the drain. It never blocks and never fails; an
// event that doesn't fit is counted in Dropped.
func (b *Buffer) Record(_ context.Context, e Event) error {
	select {
	case b.events <- e:
	default:
		b.dropped.Add(1)
	}

	return nil
}

// Dropped is how many events didn't fit.
func (b *Buffer) Dropped() uint64 { return b.dropped.Load() }

// Done closes once the drain has stopped.
func (b *Buffer) Done() <-chan struct{} { return b.done }

func (b *Buffer) drain(ctx context.Context) {
	defer close(b.done)

	var (
		lastWarn    time.Time
		lastDropped uint64
	)

	write := func(e Event) {
		err := b.write(e)
		dropped := b.Dropped()

		if (err != nil || dropped != lastDropped) && time.Since(lastWarn) >= warnEvery {
			lastWarn, lastDropped = time.Now(), dropped

			slog.Warn("server events: events were lost or could not be written", "error", err, "dropped", dropped)
		}
	}

	for {
		select {
		case e := <-b.events:
			write(e)
		case <-ctx.Done():
			for {
				select {
				case e := <-b.events:
					write(e)
				default:
					return
				}
			}
		}
	}
}

// write stores one event and turns a panic in the sink into an error, so one
// bad write can't end the drain.
func (b *Buffer) write(e Event) (err error) {
	defer func() {
		if r := recover(); r != nil {
			err = fmt.Errorf("%w: %s", errSinkPanicked, logmask.Text(fmt.Sprint(r)))

			slog.Error("server events: the sink panicked",
				"panic", logmask.Text(fmt.Sprint(r)), "stack", logmask.Text(string(debug.Stack())))
		}
	}()

	ctx, cancel := context.WithTimeout(context.Background(), writeTimeout)
	defer cancel()

	if err := b.sink.Record(ctx, e); err != nil {
		return fmt.Errorf("record event: %w", err)
	}

	return nil
}
