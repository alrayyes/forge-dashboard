package main

import (
	"database/sql"
	_ "embed"
	"fmt"
	"os"
	"path/filepath"
	"strings"
	"testing"

	"github.com/alrayyes/forge-dashboard/internal/dbdsn"
	"github.com/alrayyes/forge-dashboard/internal/dbmigrate"
	"github.com/alrayyes/forge-dashboard/internal/settings"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
	_ "modernc.org/sqlite"
)

//go:embed testdata/v20_schema.sql
var v20Schema string

const upgradeTestKey = "MDEyMzQ1Njc4OTAxMjM0NTY3ODkwMTIzNDU2Nzg5MDE="

// v20Version is the schema version v20.0.0 leaves behind, the oldest this
// release opens.
const v20Version = 5

// seedDatabase writes a database with the tables v20.0.0 creates and a few rows
// in the ones an upgrade must not touch, stamped at version. A version of 0
// leaves it unstamped, as releases before the stamp did.
func seedDatabase(t *testing.T, path string, version int) {
	t.Helper()
	db, err := sql.Open("sqlite", dbdsn.For(path))
	require.NoError(t, err)
	defer func() { require.NoError(t, db.Close()) }()

	_, err = db.ExecContext(t.Context(), v20Schema)
	require.NoError(t, err)

	cipher, err := settings.NewCipher(upgradeTestKey)
	require.NoError(t, err)
	sealed, err := cipher.Encrypt("ghp_owner")
	require.NoError(t, err)

	for _, stmt := range []string{
		`INSERT INTO users VALUES ('b3duZXI', 'ryan', 'Ryan', '[{"id":"AQ=="}]', '2025-01-01 00:00:00')`,
		`INSERT INTO credential_metadata VALUES ('AQ', 'laptop', '2025-01-01 00:00:00')`,
		`INSERT INTO api_tokens VALUES ('t1', 'ci', 'hash', '2025-01-01 00:00:00', '2999-01-01 00:00:00', NULL)`,
		`INSERT INTO settings (id, github_token, forgejo_url, webhook_token, webhook_secret, theme, updated_at)
			VALUES (1, '` + sealed + `', 'https://git.example.com', 'hook-token', 'hook-secret', 'dark', '2025-01-01 00:00:00')`,
		`INSERT INTO ignored_repos VALUES ('github', 'octocat/hello', 1, 0)`,
	} {
		_, err = db.ExecContext(t.Context(), stmt)
		require.NoError(t, err)
	}
	if version == 0 {
		_, err = db.ExecContext(t.Context(), `DROP TABLE schema_version`)
	} else {
		_, err = db.ExecContext(t.Context(), `INSERT INTO schema_version VALUES (?)`, version)
	}
	require.NoError(t, err)
}

// startDatabase does what a start does to the database.
func startDatabase(t *testing.T) (*sql.DB, *settings.Store) {
	t.Helper()
	db, err := openUpgradedDatabase(t.Context())
	require.NoError(t, err)
	t.Cleanup(func() { _ = db.Close() })
	_, _, err = buildAuth(t.Context(), db)
	require.NoError(t, err)
	store, err := buildStores(t.Context(), db)
	require.NoError(t, err)
	limits, err := resolveServerEventLimits("", "")
	require.NoError(t, err)
	_, _, err = buildServerEvents(t.Context(), db, limits, processStart)
	require.NoError(t, err)

	return db, store
}

func TestOpenUpgradedDatabase_OlderThanV20_IsRefusedAndLeftAsItWas(t *testing.T) {
	for _, version := range []int{0, 1, 3, v20Version - 1} {
		t.Run(fmt.Sprintf("version %d", version), func(t *testing.T) {
			path := filepath.Join(t.TempDir(), "forge-dashboard.db")
			t.Setenv("DB_PATH", path)
			t.Setenv("ENCRYPTION_KEY", upgradeTestKey)
			seedDatabase(t, path, version)
			before, err := os.ReadFile(path) //nolint:gosec // the test's own file
			require.NoError(t, err)

			_, err = openUpgradedDatabase(t.Context())

			require.ErrorIs(t, err, dbmigrate.ErrOlderDatabase)
			require.ErrorContains(t, err, "run v20.0.0 first")
			after, err := os.ReadFile(path) //nolint:gosec // the test's own file
			require.NoError(t, err)
			assert.Equal(t, before, after, "nothing was written")
			files, err := filepath.Glob(path + ".*")
			require.NoError(t, err)
			assert.Empty(t, files, "no copy was taken")
		})
	}
}

// dump returns every row of table as text.
func dump(t *testing.T, db *sql.DB, table string) []string {
	t.Helper()
	rows, err := db.QueryContext(t.Context(), `SELECT * FROM `+table+` ORDER BY 1, 2`) //nolint:gosec // a table name from the test
	require.NoError(t, err)
	defer func() { _ = rows.Close() }()
	columns, err := rows.Columns()
	require.NoError(t, err)

	var out []string
	for rows.Next() {
		values := make([]any, len(columns))
		for i := range values {
			values[i] = new(any)
		}
		require.NoError(t, rows.Scan(values...))
		fields := make([]string, len(columns))
		for i, v := range values {
			fields[i] = fmt.Sprintf("%s=%v", columns[i], *v.(*any))
		}
		out = append(out, strings.Join(fields, " "))
	}
	require.NoError(t, rows.Err())

	return out
}

func TestOpenUpgradedDatabase_FromV20_StartsAndKeepsWhatWasSaved(t *testing.T) {
	path := filepath.Join(t.TempDir(), "forge-dashboard.db")
	t.Setenv("DB_PATH", path)
	t.Setenv("ENCRYPTION_KEY", upgradeTestKey)
	seedDatabase(t, path, v20Version)
	tables := []string{"users", "credential_metadata", "api_tokens", "ignored_repos"}
	seeded, err := sql.Open("sqlite", dbdsn.For(path))
	require.NoError(t, err)
	before := map[string][]string{}
	for _, table := range tables {
		before[table] = dump(t, seeded, table)
	}
	require.NoError(t, seeded.Close())

	db, store := startDatabase(t)

	// The one change to a kept row: its passkey marks the user as the owner.
	require.Len(t, before["users"], 1)
	before["users"][0] += " claimed=1"
	for _, table := range tables {
		assert.NotEmpty(t, before[table], table)
		assert.Equal(t, before[table], dump(t, db, table), table)
	}
	got, err := store.Get(t.Context())
	require.NoError(t, err)
	assert.Equal(t, "https://git.example.com", got.ForgejoURL)
	assert.Equal(t, "hook-token", got.WebhookToken)
	assert.Equal(t, "dark", got.Theme)
}

// The saved GitHub token is retired: an upgrade erases it and drops its column.
func TestOpenUpgradedDatabase_FromV20_ErasesTheSavedGitHubToken(t *testing.T) {
	path := filepath.Join(t.TempDir(), "forge-dashboard.db")
	t.Setenv("DB_PATH", path)
	t.Setenv("ENCRYPTION_KEY", upgradeTestKey)
	seedDatabase(t, path, v20Version)

	db, _ := startDatabase(t)

	assert.NotContains(t, columns(t, db), "settings.github_token")
	var version int
	require.NoError(t, db.QueryRowContext(t.Context(), `SELECT version FROM schema_version`).Scan(&version))
	assert.Equal(t, v20Version+1, version)
}

// columns lists every table.column of db.
func columns(t *testing.T, db *sql.DB) []string {
	t.Helper()
	rows, err := db.QueryContext(t.Context(), `
		SELECT m.name || '.' || c.name FROM sqlite_master m, pragma_table_info(m.name) c
		WHERE m.type = 'table' AND m.name NOT LIKE 'sqlite_%'`)
	require.NoError(t, err)
	defer func() { _ = rows.Close() }()

	var out []string
	for rows.Next() {
		var column string
		require.NoError(t, rows.Scan(&column))
		out = append(out, column)
	}
	require.NoError(t, rows.Err())

	return out
}

// The stores create each table whole, with no statement adding a column later,
// so a column missing from a CREATE TABLE would be missing from a new install.
func TestOpenUpgradedDatabase_FreshDatabase_HasEveryColumnV20Had(t *testing.T) {
	t.Setenv("ENCRYPTION_KEY", upgradeTestKey)
	old := filepath.Join(t.TempDir(), "v20.db")
	seedDatabase(t, old, v20Version)
	seeded, err := sql.Open("sqlite", dbdsn.For(old))
	require.NoError(t, err)
	t.Cleanup(func() { _ = seeded.Close() })
	t.Setenv("DB_PATH", filepath.Join(t.TempDir(), "fresh.db"))

	db, _ := startDatabase(t)

	var kept []string
	for _, column := range columns(t, seeded) {
		if column != "settings.github_token" {
			kept = append(kept, column)
		}
	}
	assert.Subset(t, columns(t, db), kept)
	var version int
	require.NoError(t, db.QueryRowContext(t.Context(), `SELECT version FROM schema_version`).Scan(&version))
	assert.Equal(t, v20Version+1, version)
}
