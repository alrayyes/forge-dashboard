package main

import (
	"context"
	"database/sql"
	"fmt"
	"time"

	"github.com/alrayyes/forge-dashboard/internal/serverevent"
)

// eventBufferSize is how many events wait for the database before more are
// dropped.
const eventBufferSize = 1024

// buildServerEvents opens the store of what the server did, with the default
// limits, makes sure its table exists, and returns it for reading. Requests record through a buffer,
// so a slow database never holds one up; the buffer writes what is left when
// ctx ends.
func buildServerEvents(ctx context.Context, db *sql.DB) (*serverevent.Buffer, *serverevent.Store, error) {
	store, err := serverevent.NewStore(db, serverevent.DefaultLimits(), nil)
	if err != nil {
		return nil, nil, fmt.Errorf("server events: %w", err)
	}

	if err := store.Init(ctx); err != nil {
		return nil, nil, fmt.Errorf("server events: %w", err)
	}

	return serverevent.NewBuffer(ctx, store, eventBufferSize), store, nil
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
