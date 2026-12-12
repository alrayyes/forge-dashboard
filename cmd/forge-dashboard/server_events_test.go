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
	_ "modernc.org/sqlite"
)

func TestBuildServerEvents_ReturnsAStoreThatKeepsWhatItIsGiven(t *testing.T) {
	db, err := sql.Open("sqlite", dbdsn.For(filepath.Join(t.TempDir(), "events.db")))
	require.NoError(t, err)
	t.Cleanup(func() { _ = db.Close() })

	events, _, err := buildServerEvents(t.Context(), db)
	require.NoError(t, err)
	require.NoError(t, events.Record(t.Context(), serverevent.Event{Type: serverevent.TypeRequest, Subject: "GET /x", Actor: "anonymous"}))

	assert.Eventually(t, func() bool {
		var n int

		return db.QueryRowContext(t.Context(), `SELECT count(*) FROM server_events`).Scan(&n) == nil && n == 1
	}, 5*time.Second, 10*time.Millisecond)
}

func TestWaitForEvents(t *testing.T) {
	t.Parallel()

	t.Run("returns true once the buffer has finished", func(t *testing.T) {
		t.Parallel()

		done := make(chan struct{})
		close(done)

		assert.True(t, waitForEvents(done, time.Second))
	})

	t.Run("gives up after the timeout when a write is stuck", func(t *testing.T) {
		t.Parallel()

		assert.False(t, waitForEvents(make(chan struct{}), 20*time.Millisecond))
	})
}

func TestBuildServerEvents_FlushesWhatIsLeftWhenTheContextEnds(t *testing.T) {
	db, err := sql.Open("sqlite", dbdsn.For(filepath.Join(t.TempDir(), "events.db")))
	require.NoError(t, err)
	t.Cleanup(func() { _ = db.Close() })

	ctx, cancel := context.WithCancel(t.Context())
	events, _, err := buildServerEvents(ctx, db)
	require.NoError(t, err)
	require.NoError(t, events.Record(ctx, serverevent.Event{Type: serverevent.TypeRequest, Subject: "GET /x", Actor: "anonymous"}))

	cancel()
	require.True(t, waitForEvents(events.Done(), 5*time.Second))

	var n int
	require.NoError(t, db.QueryRowContext(t.Context(), `SELECT count(*) FROM server_events`).Scan(&n))
	assert.Equal(t, 1, n)
}
