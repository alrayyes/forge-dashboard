package api_test

import (
	"database/sql"
	"os"
	"path/filepath"
	"testing"
	"time"

	"github.com/alrayyes/forge-dashboard/internal/dbdsn"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

// closeDatabase closes db and returns once its last connection is closed.
// sql.DB.Close leaves a connection in use open until it is handed back, and a
// read a handler left running can still hold one after the server has closed,
// writing to the directory TempDir is about to remove.
func closeDatabase(tb testing.TB, db *sql.DB) {
	tb.Helper()
	if err := db.Close(); err != nil {
		tb.Errorf("closing the database: %v", err)
	}
	assert.Eventually(tb, func() bool { return db.Stats().OpenConnections == 0 },
		pollBudget, time.Millisecond, "a database connection stayed open")
}

// openMigratedDatabase opens a database of the test's own with the auth and
// settings schemas already applied, and closes it when the test ends.
func openMigratedDatabase(tb testing.TB) *sql.DB {
	tb.Helper()

	path := filepath.Join(tb.TempDir(), "app.db")
	require.NoError(tb, os.WriteFile(path, migratedDatabaseTemplate(tb), 0o600))
	db, err := sql.Open("sqlite", dbdsn.For(path))
	require.NoError(tb, err)
	tb.Cleanup(func() { closeDatabase(tb, db) })

	return db
}

// A read a handler leaves running, such as the leaked secret count's, can
// still hold a connection after the server has closed.
func TestCloseDatabase_ReturnsOnlyOnceAConnectionInUseIsClosed(t *testing.T) {
	t.Parallel()

	db, err := sql.Open("sqlite", dbdsn.For(filepath.Join(t.TempDir(), "app.db")))
	require.NoError(t, err)
	conn, err := db.Conn(t.Context())
	require.NoError(t, err)

	closed := make(chan struct{})
	go func() {
		defer close(closed)
		closeDatabase(t, db)
	}()

	select {
	case <-closed:
		t.Error("closeDatabase returned with a connection still open")
	case <-time.After(100 * time.Millisecond):
	}
	require.NoError(t, conn.Close())
	<-closed
}
