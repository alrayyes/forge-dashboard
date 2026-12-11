package main

import (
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

	events, err := buildServerEvents(t.Context(), db)
	require.NoError(t, err)
	require.NoError(t, events.Record(t.Context(), serverevent.Event{Type: serverevent.TypeRequest, Subject: "GET /x", Actor: "anonymous"}))

	assert.Eventually(t, func() bool {
		var n int

		return db.QueryRowContext(t.Context(), `SELECT count(*) FROM server_events`).Scan(&n) == nil && n == 1
	}, 5*time.Second, 10*time.Millisecond)
}
