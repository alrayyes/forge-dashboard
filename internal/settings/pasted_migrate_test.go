package settings_test

import (
	"database/sql"
	"log/slog"
	"path/filepath"
	"testing"

	"github.com/alrayyes/forge-dashboard/internal/dbdsn"
	"github.com/alrayyes/forge-dashboard/internal/settings"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

// pastedDB is a database as the release before this one left it, with only the
// tables and columns the step reads.
func pastedDB(t *testing.T, statements ...string) *sql.DB {
	t.Helper()
	db, err := sql.Open("sqlite", dbdsn.For(filepath.Join(t.TempDir(), "pasted.db")))
	require.NoError(t, err)
	t.Cleanup(func() { _ = db.Close() })
	for _, s := range statements {
		_, err := db.ExecContext(t.Context(), s)
		require.NoError(t, err, s)
	}

	return db
}

const (
	pastedSettings = `CREATE TABLE settings (id INTEGER PRIMARY KEY, github_token TEXT NOT NULL DEFAULT '',
		forgejo_token TEXT NOT NULL DEFAULT '', github_app_installation_id INTEGER NOT NULL DEFAULT 0)`
	pastedRow           = `INSERT INTO settings VALUES (1, 'sealed-gh', 'sealed-fj', 10)`
	pastedInstallations = `CREATE TABLE github_app_installations (installation_id INTEGER PRIMARY KEY, account_login TEXT NOT NULL DEFAULT '')`
	pastedKnown         = `CREATE TABLE github_app_known_installations (installation_id INTEGER PRIMARY KEY, removed BOOLEAN NOT NULL DEFAULT 1)`
)

func runPastedSteps(t *testing.T, db *sql.DB) {
	t.Helper()
	for _, step := range settings.PastedCredentialMigrationSteps(slog.New(slog.DiscardHandler)) {
		require.NoError(t, step.Run(t.Context(), db))
	}
}

func column[T any](t *testing.T, db *sql.DB, query string) []T {
	t.Helper()
	rows, err := db.QueryContext(t.Context(), query)
	require.NoError(t, err)
	defer func() { _ = rows.Close() }()
	var out []T
	for rows.Next() {
		var v T
		require.NoError(t, rows.Scan(&v))
		out = append(out, v)
	}
	require.NoError(t, rows.Err())

	return out
}

func TestPastedCredentialStep_DropsThePastedCredentialsAndKeepsTheGitHubToken(t *testing.T) {
	db := pastedDB(t, pastedSettings, pastedRow)

	runPastedSteps(t, db)

	assert.Equal(t, []string{"id", "github_token"}, column[string](t, db, `SELECT name FROM pragma_table_info('settings')`))
	assert.Equal(t, []string{"sealed-gh"}, column[string](t, db, `SELECT github_token FROM settings`))
}

// A typed ID was saved with no account name and no listing. What a sign-in or
// GitHub's webhook saved has one or the other.
func TestPastedCredentialStep_KeepsTheInstallationsSigningInSaved(t *testing.T) {
	db := pastedDB(t, pastedSettings, pastedRow, pastedInstallations, pastedKnown,
		`INSERT INTO github_app_installations VALUES (10, ''), (20, 'octo-org'), (30, ''), (40, '')`,
		`INSERT INTO github_app_known_installations VALUES (30, 0), (40, 1)`)

	runPastedSteps(t, db)

	assert.Equal(t, []int64{20, 30}, column[int64](t, db, `SELECT installation_id FROM github_app_installations ORDER BY 1`))
	assert.Equal(t, []int64{30, 40}, column[int64](t, db, `SELECT installation_id FROM github_app_known_installations ORDER BY 1`),
		"a dropped ID isn't remembered as removed, so signing in can add it again")
}

// The known-installations table and its removed column came in later releases.
func TestPastedCredentialStep_OlderTables(t *testing.T) {
	for name, known := range map[string][]string{
		"no known installations table": nil,
		"no removed column": {
			`CREATE TABLE github_app_known_installations (installation_id INTEGER PRIMARY KEY)`,
			`INSERT INTO github_app_known_installations VALUES (10)`,
		},
	} {
		t.Run(name, func(t *testing.T) {
			db := pastedDB(t, append([]string{
				pastedSettings, pastedRow, pastedInstallations,
				`INSERT INTO github_app_installations VALUES (10, ''), (20, 'octo-org')`,
			}, known...)...)

			runPastedSteps(t, db)

			assert.Equal(t, []int64{20}, column[int64](t, db, `SELECT installation_id FROM github_app_installations`))
		})
	}
}

func TestPastedCredentialStep_RunsOnADatabaseWithoutThem(t *testing.T) {
	db := openMigratedDB(t)

	runPastedSteps(t, db)

	assert.NotContains(t, column[string](t, db, `SELECT name FROM pragma_table_info('settings')`), "forgejo_token")
}
