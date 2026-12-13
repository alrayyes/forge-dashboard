package serverevent

import (
	"context"
	"fmt"
	"maps"
	"strconv"
	"sync"
	"time"
)

// attrSuppressed counts the events a Coalescer left out before this one.
const attrSuppressed = "suppressed"

// Coalescer keeps at most one event a window for each key, so a repeated
// failure can't push older events out of the bounded log. The next event it
// keeps says how many it left out. Keys must come from a fixed set, since each
// is remembered for good.
type Coalescer struct {
	sink   Sink
	window time.Duration
	now    func() time.Time

	mu   sync.Mutex
	seen map[string]*coalesced
}

type coalesced struct {
	kept    time.Time
	leftOut int
}

// NewCoalescer records into sink, reading the time from now.
func NewCoalescer(sink Sink, window time.Duration, now func() time.Time) *Coalescer {
	return &Coalescer{sink: sink, window: window, now: now, seen: map[string]*coalesced{}}
}

// Record records e, unless an event under key was recorded within the window.
func (c *Coalescer) Record(ctx context.Context, key string, e Event) error {
	leftOut, keep := c.admit(key)
	if !keep {
		return nil
	}

	if leftOut > 0 {
		attrs := maps.Clone(e.Attrs)
		if attrs == nil {
			attrs = map[string]string{}
		}

		attrs[attrSuppressed] = strconv.Itoa(leftOut)
		e.Attrs = attrs
	}

	if err := c.sink.Record(ctx, e); err != nil {
		return fmt.Errorf("serverevent: record a coalesced event: %w", err)
	}

	return nil
}

func (c *Coalescer) admit(key string) (leftOut int, keep bool) {
	c.mu.Lock()
	defer c.mu.Unlock()

	now := c.now()

	last, ok := c.seen[key]
	if !ok {
		c.seen[key] = &coalesced{kept: now}

		return 0, true
	}

	if now.Sub(last.kept) < c.window {
		last.leftOut++

		return 0, false
	}

	leftOut, last.kept, last.leftOut = last.leftOut, now, 0

	return leftOut, true
}
