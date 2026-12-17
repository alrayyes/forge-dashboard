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

	events, _, err := buildServerEvents(t.Context(), db, serverevent.DefaultLimits(), time.Now())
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
	events, _, err := buildServerEvents(ctx, db, serverevent.DefaultLimits(), time.Now())
	require.NoError(t, err)
	require.NoError(t, events.Record(ctx, serverevent.Event{Type: serverevent.TypeRequest, Subject: "GET /x", Actor: "anonymous"}))

	cancel()
	require.True(t, waitForEvents(events.Done(), 5*time.Second))

	var n int
	require.NoError(t, db.QueryRowContext(t.Context(), `SELECT count(*) FROM server_events`).Scan(&n))
	assert.Equal(t, 1, n)
}

func TestResolveServerEventLimits(t *testing.T) {
	t.Parallel()

	t.Run("unset settings are the defaults", func(t *testing.T) {
		t.Parallel()

		got, err := resolveServerEventLimits("", "")
		require.NoError(t, err)
		assert.Equal(t, serverevent.DefaultLimits(), got)
	})

	t.Run("a setting up to its ceiling is used", func(t *testing.T) {
		t.Parallel()

		got, err := resolveServerEventLimits("720h", "1000000")
		require.NoError(t, err)
		assert.Equal(t, serverevent.MaxRetention, got.Retention)
		assert.Equal(t, serverevent.MaxRowsCeiling, got.MaxRows)
		assert.Equal(t, serverevent.DefaultMaxRead, got.MaxRead)
	})

	for name, tc := range map[string]struct{ retention, maxRows, variable string }{
		"retention over the ceiling":  {retention: "721h", variable: "SERVER_EVENTS_RETENTION"},
		"retention of zero":           {retention: "0s", variable: "SERVER_EVENTS_RETENTION"},
		"retention that is negative":  {retention: "-1h", variable: "SERVER_EVENTS_RETENTION"},
		"retention in days":           {retention: "7d", variable: "SERVER_EVENTS_RETENTION"},
		"row limit over the ceiling":  {maxRows: "1000001", variable: "SERVER_EVENTS_MAX_ROWS"},
		"row limit of zero":           {maxRows: "0", variable: "SERVER_EVENTS_MAX_ROWS"},
		"row limit that is not whole": {maxRows: "1.5", variable: "SERVER_EVENTS_MAX_ROWS"},
	} {
		t.Run(name+" is refused, naming the variable", func(t *testing.T) {
			t.Parallel()

			_, err := resolveServerEventLimits(tc.retention, tc.maxRows)
			require.ErrorContains(t, err, tc.variable)
		})
	}
}

func TestRun_RefusesAServerEventLimitOverItsCeiling(t *testing.T) {
	t.Setenv("SERVER_EVENTS_MAX_ROWS", "1000001")

	require.ErrorIs(t, run(), serverevent.ErrLimit)
}

func TestBuildServerEvents_KeepsEventsForTheRetentionItIsGiven(t *testing.T) {
	db, err := sql.Open("sqlite", dbdsn.For(filepath.Join(t.TempDir(), "events.db")))
	require.NoError(t, err)
	t.Cleanup(func() { _ = db.Close() })

	limits := serverevent.DefaultLimits()
	limits.Retention = time.Hour
	_, store, err := buildServerEvents(t.Context(), db, limits, time.Now())
	require.NoError(t, err)

	for _, age := range []time.Duration{2 * time.Hour, time.Minute} {
		require.NoError(t, store.Record(t.Context(), serverevent.Event{
			At: time.Now().Add(-age), Type: serverevent.TypeRequest, Subject: "GET /x",
		}))
	}

	page, err := store.Read(t.Context(), serverevent.Query{})
	require.NoError(t, err)
	assert.Len(t, page.Events, 1)
}

func TestBuildServerEvents_TagsWhatIsRecordedRightAfterTheStart(t *testing.T) {
	db, err := sql.Open("sqlite", dbdsn.For(filepath.Join(t.TempDir(), "events.db")))
	require.NoError(t, err)
	t.Cleanup(func() { _ = db.Close() })

	events, _, err := buildServerEvents(t.Context(), db, serverevent.DefaultLimits(), time.Now())
	require.NoError(t, err)
	require.NoError(t, events.Record(t.Context(), serverevent.Event{Type: serverevent.TypeRequest, Subject: "GET /x", Actor: "anonymous"}))

	assert.Eventually(t, func() bool {
		var n int

		return db.QueryRowContext(t.Context(), `SELECT count(*) FROM server_events WHERE attrs LIKE '%"after_start":"true"%'`).Scan(&n) == nil && n == 1
	}, 5*time.Second, 10*time.Millisecond)
}
