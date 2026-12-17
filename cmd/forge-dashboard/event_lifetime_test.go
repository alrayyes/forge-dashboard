package main

import (
	"context"
	"database/sql"
	"path/filepath"
	"testing"
	"time"

	"github.com/alrayyes/forge-dashboard/internal/dbdsn"
	"github.com/alrayyes/forge-dashboard/internal/serverevent"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

// The open streams end after the signal has arrived, so what they record then
// must still reach the store.
func TestEventsLifetime_KeepsWhatIsRecordedAfterTheShutdownSignal(t *testing.T) {
	t.Parallel()

	db, err := sql.Open("sqlite", dbdsn.For(filepath.Join(t.TempDir(), "app.db")))
	require.NoError(t, err)
	t.Cleanup(func() { _ = db.Close() })

	signalled, signal := context.WithCancel(t.Context())
	eventsCtx, flush := eventsLifetime(signalled)
	events, _, err := buildServerEvents(eventsCtx, db, serverevent.DefaultLimits(), time.Now())
	require.NoError(t, err)

	signal()
	require.NoError(t, eventsCtx.Err(), "the buffer stops with the flush, not with the signal")
	require.NoError(t, events.Record(t.Context(), serverevent.Event{Type: serverevent.TypeStream, Subject: "stream"}))
	require.True(t, flush(events.Done()))

	var n int
	require.NoError(t, db.QueryRowContext(t.Context(), `SELECT count(*) FROM server_events`).Scan(&n))
	assert.Equal(t, 1, n)
}
