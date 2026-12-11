package main

import (
	"context"
	"database/sql"
	"fmt"

	"github.com/alrayyes/forge-dashboard/internal/serverevent"
)

// buildServerEvents opens the store of what the server did, with the default
// limits, and makes sure its table exists.
func buildServerEvents(ctx context.Context, db *sql.DB) (*serverevent.Store, error) {
	store, err := serverevent.NewStore(db, serverevent.DefaultLimits(), nil)
	if err != nil {
		return nil, fmt.Errorf("server events: %w", err)
	}

	if err := store.Init(ctx); err != nil {
		return nil, fmt.Errorf("server events: %w", err)
	}

	return store, nil
}
