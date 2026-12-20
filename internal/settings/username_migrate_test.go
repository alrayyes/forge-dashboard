package settings_test

import (
	"database/sql"
	"log/slog"
	"testing"

	"github.com/alrayyes/forge-dashboard/internal/settings"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

const (
	usernameSettings = `CREATE TABLE settings (id INTEGER PRIMARY KEY, github_token TEXT NOT NULL DEFAULT '',
		github_username TEXT NOT NULL DEFAULT '', forgejo_url TEXT NOT NULL DEFAULT '',
		forgejo_username TEXT NOT NULL DEFAULT '')`
	usernameRow   = `INSERT INTO settings VALUES (1, 'sealed-gh', 'typed-gh', 'https://git.example.com', 'typed-or-signed-in')`
	usernameLinks = `CREATE TABLE oauth_tokens (forge TEXT PRIMARY KEY)`
)

func runUsernameSteps(t *testing.T, db *sql.DB) {
	t.Helper()
	for _, step := range settings.UsernameMigrationSteps(slog.New(slog.DiscardHandler)) {
		require.NoError(t, step.Run(t.Context(), db))
	}
}

func TestUsernameStep_DropsTheSavedUsernamesAndNothingElse(t *testing.T) {
	db := pastedDB(t, usernameSettings, usernameRow, usernameLinks)

	runUsernameSteps(t, db)

	assert.Equal(t, []string{"id", "github_token", "forgejo_url", "forgejo_account"},
		column[string](t, db, `SELECT name FROM pragma_table_info('settings')`))
	assert.Equal(t, []string{"sealed-gh|https://git.example.com|"},
		column[string](t, db, `SELECT github_token || '|' || forgejo_url || '|' || forgejo_account FROM settings`))
}

// Signing in saved the account's name where a typed one went, and a linked
// account is what says whose review is requested.
func TestUsernameStep_KeepsTheSignedInForgejoAccountName(t *testing.T) {
	db := pastedDB(t, usernameSettings, usernameRow, usernameLinks,
		`INSERT INTO oauth_tokens VALUES ('forgejo')`)

	runUsernameSteps(t, db)

	assert.Equal(t, []string{"typed-or-signed-in"}, column[string](t, db, `SELECT forgejo_account FROM settings`))
}

func TestUsernameStep_AGitHubLinkKeepsNoForgejoName(t *testing.T) {
	db := pastedDB(t, usernameSettings, usernameRow, usernameLinks,
		`INSERT INTO oauth_tokens VALUES ('github')`)

	runUsernameSteps(t, db)

	assert.Equal(t, []string{""}, column[string](t, db, `SELECT forgejo_account FROM settings`))
}

// Sign-in tables came in later releases.
func TestUsernameStep_WithoutASignInTable(t *testing.T) {
	db := pastedDB(t, usernameSettings, usernameRow)

	runUsernameSteps(t, db)

	assert.Equal(t, []string{""}, column[string](t, db, `SELECT forgejo_account FROM settings`))
}

func TestUsernameStep_RunsOnADatabaseWithoutThem(t *testing.T) {
	db := openMigratedDB(t)

	runUsernameSteps(t, db)
	runUsernameSteps(t, db)

	names := column[string](t, db, `SELECT name FROM pragma_table_info('settings')`)
	assert.NotContains(t, names, "github_username")
	assert.NotContains(t, names, "forgejo_username")
}
