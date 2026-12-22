package dbdsn_test

import (
	"context"
	"database/sql"
	"path/filepath"
	"testing"
	"time"

	"github.com/alrayyes/forge-dashboard/internal/dbdsn"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
	_ "modernc.org/sqlite"
)

func openTemp(t *testing.T) *sql.DB {
	t.Helper()

	db, err := sql.Open("sqlite", dbdsn.For(filepath.Join(t.TempDir(), "app.db")))
	require.NoError(t, err)
	t.Cleanup(func() { _ = db.Close() })

	return db
}

func pragma(t *testing.T, db *sql.DB, name string) int64 {
	t.Helper()

	var v int64
	require.NoError(t, db.QueryRowContext(context.Background(), "PRAGMA "+name).Scan(&v))

	return v
}

func TestFor_OpensWithTheBusyTimeoutWALAndImmediateTransactions(t *testing.T) {
	t.Parallel()

	db := openTemp(t)

	assert.EqualValues(t, 30000, pragma(t, db, "busy_timeout"))

	var mode string
	require.NoError(t, db.QueryRowContext(context.Background(), "PRAGMA journal_mode").Scan(&mode))
	assert.Equal(t, "wal", mode)
}

func TestFor_CapsThePageCacheToTwoMiBPerConnection(t *testing.T) {
	t.Parallel()

	assert.EqualValues(t, -2048, pragma(t, openTemp(t), "cache_size"))
}

func TestFor_TurnsMemoryMappingOff(t *testing.T) {
	t.Parallel()

	assert.EqualValues(t, 0, pragma(t, openTemp(t), "mmap_size"))
}

func TestFor_BoundsTheWALFileAtSixtyFourMiB(t *testing.T) {
	t.Parallel()

	assert.EqualValues(t, 64<<20, pragma(t, openTemp(t), "journal_size_limit"))
}

func TestConfigure_CapsOpenConnectionsAndExpiresIdleOnes(t *testing.T) {
	t.Parallel()

	db := openTemp(t)
	dbdsn.Configure(db)

	assert.Equal(t, dbdsn.MaxOpenConns, db.Stats().MaxOpenConnections)
	assert.Equal(t, 4, dbdsn.MaxOpenConns)
	assert.Equal(t, 5*time.Minute, dbdsn.ConnMaxIdleTime)
}

func TestConfigure_ClosesConnectionsIdleBeyondTheIdleCap(t *testing.T) {
	t.Parallel()

	db := openTemp(t)
	dbdsn.Configure(db)

	ctx := context.Background()
	conns := make([]*sql.Conn, 0, dbdsn.MaxOpenConns)
	for range dbdsn.MaxOpenConns {
		c, err := db.Conn(ctx)
		require.NoError(t, err)
		conns = append(conns, c)
	}
	for _, c := range conns {
		require.NoError(t, c.Close())
	}

	stats := db.Stats()
	assert.Equal(t, dbdsn.MaxIdleConns, stats.Idle)
	assert.EqualValues(t, dbdsn.MaxOpenConns-dbdsn.MaxIdleConns, stats.MaxIdleClosed)
}

func TestConfigure_ClosesAnIdleConnectionAfterTheIdleTime(t *testing.T) {
	t.Parallel()

	db := openTemp(t)
	dbdsn.ConfigureWithIdleTime(db, 20*time.Millisecond)

	c, err := db.Conn(context.Background())
	require.NoError(t, err)
	require.NoError(t, c.Close())

	assert.Eventually(t, func() bool {
		return db.Stats().MaxIdleTimeClosed > 0
	}, 5*time.Second, 10*time.Millisecond)
}

func TestFor_BeginsTransactionsWithTheWriteLock(t *testing.T) {
	t.Parallel()

	db := openTemp(t)
	dbdsn.Configure(db)

	first, err := db.BeginTx(context.Background(), nil)
	require.NoError(t, err)
	t.Cleanup(func() { _ = first.Rollback() })

	// A deferred BEGIN returns at once. BEGIN IMMEDIATE waits on the first
	// transaction's write lock, so this one is still waiting when its context ends.
	ctx, cancel := context.WithTimeout(context.Background(), 200*time.Millisecond)
	defer cancel()

	second, err := db.BeginTx(ctx, nil)
	if err == nil {
		_ = second.Rollback()
	}
	require.Error(t, err)
}

func TestConfigure_PragmasHoldOnEveryConnectionOfTheCappedPool(t *testing.T) {
	t.Parallel()

	db := openTemp(t)
	dbdsn.Configure(db)

	ctx := context.Background()
	conns := make([]*sql.Conn, 0, dbdsn.MaxOpenConns)
	for range dbdsn.MaxOpenConns {
		c, err := db.Conn(ctx)
		require.NoError(t, err)
		conns = append(conns, c)
	}
	for _, c := range conns {
		var v int64
		require.NoError(t, c.QueryRowContext(ctx, "PRAGMA cache_size").Scan(&v))
		assert.EqualValues(t, -2048, v)
		_ = c.Close()
	}
}
