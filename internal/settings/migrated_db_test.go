package settings_test

import (
	"context"
	"database/sql"
	"os"
	"path/filepath"
	"sync"
	"testing"

	"github.com/alrayyes/forge-dashboard/internal/dbdsn"
	"github.com/alrayyes/forge-dashboard/internal/settings"
	"github.com/stretchr/testify/require"
	_ "modernc.org/sqlite"
)

// migratedDB is the file of a database Init has already run on, built once. A
// test that only needs a ready database copies it instead of creating every
// table again; Init on the copy is still the one the test runs.
var migratedDB = sync.OnceValues(func() ([]byte, error) {
	dir, err := os.MkdirTemp("", "settings-template-")
	if err != nil {
		return nil, err //nolint:wrapcheck // test helper
	}
	defer func() { _ = os.RemoveAll(dir) }()

	path := filepath.Join(dir, "settings.db")

	db, err := sql.Open("sqlite", dbdsn.For(path))
	if err != nil {
		return nil, err //nolint:wrapcheck // test helper
	}

	if err := settings.NewStore(db, nil).Init(context.Background()); err != nil {
		_ = db.Close()

		return nil, err //nolint:wrapcheck // test helper
	}

	// Closing the last connection folds the write-ahead log into the file.
	if err := db.Close(); err != nil {
		return nil, err //nolint:wrapcheck // test helper
	}

	return os.ReadFile(path) //nolint:gosec // reading the file it just wrote
})

// openMigratedDB opens a database of its own that already has every table.
func openMigratedDB(t *testing.T) *sql.DB {
	t.Helper()

	file, err := migratedDB()
	require.NoError(t, err)

	path := filepath.Join(t.TempDir(), "settings.db")
	require.NoError(t, os.WriteFile(path, file, 0o600))

	db, err := sql.Open("sqlite", dbdsn.For(path))
	require.NoError(t, err)
	t.Cleanup(func() { _ = db.Close() })

	return db
}
