package main

import (
	"context"
	"database/sql"
	"fmt"
	"strconv"
	"time"

	"github.com/alrayyes/forge-dashboard/internal/serverevent"
)

// eventBufferSize is how many events wait for the database before more are
// dropped.
const eventBufferSize = 1024

// resolveServerEventLimits reads SERVER_EVENTS_RETENTION, a Go duration, and
// SERVER_EVENTS_MAX_ROWS. Empty means the default. A value that does not parse,
// is not over zero or is past its ceiling stops the start, so a typo never
// keeps less, or more, than was asked for.
func resolveServerEventLimits(retention, maxRows string) (serverevent.Limits, error) {
	limits := serverevent.DefaultLimits()

	if retention != "" {
		d, err := time.ParseDuration(retention)
		if err != nil {
			return limits, fmt.Errorf("invalid SERVER_EVENTS_RETENTION %q (want a duration such as 72h): %w", retention, err)
		}
		limits.Retention = d
		if err := limits.Validate(); err != nil {
			return limits, fmt.Errorf("invalid SERVER_EVENTS_RETENTION %q: %w", retention, err)
		}
	}

	if maxRows != "" {
		n, err := strconv.Atoi(maxRows)
		if err != nil {
			return limits, fmt.Errorf("invalid SERVER_EVENTS_MAX_ROWS %q (want a whole number): %w", maxRows, err)
		}
		limits.MaxRows = n
		if err := limits.Validate(); err != nil {
			return limits, fmt.Errorf("invalid SERVER_EVENTS_MAX_ROWS %q: %w", maxRows, err)
		}
	}

	return limits, nil
}

// buildServerEvents opens the store of what the server did, bounded by
// limits, makes sure its table exists, and returns it for reading. Requests record through a buffer,
// so a slow database never holds one up; the buffer writes what is left when
// ctx ends. Events recorded within earlyWindow of started are tagged as the
// restart's.
func buildServerEvents(ctx context.Context, db *sql.DB, limits serverevent.Limits, started time.Time) (*serverevent.Buffer, *serverevent.Store, error) {
	store, err := serverevent.NewStore(db, limits, nil)
	if err != nil {
		return nil, nil, fmt.Errorf("server events: %w", err)
	}

	if err := store.Init(ctx); err != nil {
		return nil, nil, fmt.Errorf("server events: %w", err)
	}

	return serverevent.NewBuffer(ctx, newEarlySink(store, started, earlyWindow, time.Now), eventBufferSize), store, nil
}

// eventFlushTimeout is how long shutdown waits for the buffered events to be
// written. The database is closed with the process, so this is the last
// chance; a stuck write must not hold the exit for long.
const eventFlushTimeout = 3 * time.Second

// waitForEvents blocks until the event buffer has written what is left, or
// timeout passes. It reports whether the flush finished.
func waitForEvents(done <-chan struct{}, timeout time.Duration) bool {
	select {
	case <-done:
		return true
	case <-time.After(timeout):
		return false
	}
}
