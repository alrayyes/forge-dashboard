package main

import (
	"context"
	"database/sql"
	"fmt"

	"github.com/alrayyes/forge-dashboard/internal/serverevent"
)

// eventBufferSize is how many events wait for the database before more are
// dropped.
const eventBufferSize = 1024

// buildServerEvents opens the store of what the server did, with the default
// limits, and makes sure its table exists. Requests record through a buffer,
// so a slow database never holds one up; the buffer writes what is left when
// ctx ends.
func buildServerEvents(ctx context.Context, db *sql.DB) (*serverevent.Buffer, error) {
	store, err := serverevent.NewStore(db, serverevent.DefaultLimits(), nil)
	if err != nil {
		return nil, fmt.Errorf("server events: %w", err)
	}

	if err := store.Init(ctx); err != nil {
		return nil, fmt.Errorf("server events: %w", err)
	}

	return serverevent.NewBuffer(ctx, store, eventBufferSize), nil
}
