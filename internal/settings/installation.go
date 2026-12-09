package settings

import (
	"context"
	"database/sql"
	"errors"
	"fmt"
	"log/slog"
	"strings"
	"time"

	"github.com/alrayyes/forge-dashboard/internal/dbmigrate"
)

// InstallationConnected is the status of an installation whose ID GitHub
// confirmed for the connected user and that reads can use.
const InstallationConnected = "connected"

// Installation is one installation of the GitHub App: one account or org the
// owner installed it on (#4575).
type Installation struct {
	// ID is GitHub's installation ID. It is no secret: it means nothing
	// without the App's private key, so it is stored as a plain integer.
	ID int64
	// AccountLogin is the account or org the App is installed on. Empty for an
	// installation copied from the old single setting, whose account was never
	// recorded.
	AccountLogin string
	// Enabled says whether reads use this installation.
	Enabled bool
	// Status is InstallationConnected.
	Status string
	// Hidden is the owner's choice not to show this installation on the board
	// (#4588). It outlasts a suspension: lifting one doesn't undo it.
	Hidden bool
}

// installationsSchema holds one row per installation. position keeps the order
// they were added in, so "the first" is stable. The migration step writes the
// same shape out for itself.
const installationsSchema = `
	CREATE TABLE IF NOT EXISTS github_app_installations (
		installation_id INTEGER PRIMARY KEY,
		account_login TEXT NOT NULL DEFAULT '',
		enabled BOOLEAN NOT NULL DEFAULT 1,
		status TEXT NOT NULL DEFAULT 'connected',
		position INTEGER NOT NULL,
		hidden BOOLEAN NOT NULL DEFAULT 0
	);
`

// InstallationMigrationSteps are the schema steps that move the single saved
// installation ID into the installations table. They are appended after the
// settings and auth steps, since a step's position is its version number.
func InstallationMigrationSteps(log *slog.Logger) []dbmigrate.Step {
	return []dbmigrate.Step{{
		Name:   "copy the saved GitHub App installation ID into the installations table",
		Tables: []string{"github_app_installations"},
		Run: func(ctx context.Context, tx dbmigrate.Tx) error {
			return copyInstallationID(ctx, tx, log)
		},
	}}
}

func copyInstallationID(ctx context.Context, tx dbmigrate.Tx, log *slog.Logger) error {
	if _, err := tx.ExecContext(ctx, installationsSchema); err != nil {
		return fmt.Errorf("create installations table: %w", err)
	}

	// The saved column stays as it was: a rollback to the previous release
	// still finds its installation there.
	res, err := tx.ExecContext(ctx, `
		INSERT OR IGNORE INTO github_app_installations (installation_id, enabled, status, position)
		SELECT github_app_installation_id, 1, 'connected', 1 FROM settings WHERE github_app_installation_id != 0`)
	if err != nil {
		return fmt.Errorf("copy the installation ID: %w", err)
	}

	n, _ := res.RowsAffected()
	log.Info("migrate: installation ID copied", slog.Int64("rows", n))

	return nil
}

// Installations returns every installation in the order it was added.
func (s *Store) Installations(ctx context.Context) ([]Installation, error) {
	return listInstallations(ctx, s.db)
}

type queryer interface {
	QueryContext(ctx context.Context, query string, args ...any) (*sql.Rows, error)
	QueryRowContext(ctx context.Context, query string, args ...any) *sql.Row
	ExecContext(ctx context.Context, query string, args ...any) (sql.Result, error)
}

func listInstallations(ctx context.Context, q queryer) ([]Installation, error) {
	rows, err := q.QueryContext(ctx, `
		SELECT installation_id, account_login, enabled, status, hidden
		FROM github_app_installations ORDER BY position, installation_id`)
	if err != nil {
		return nil, fmt.Errorf("settings: list installations: %w", err)
	}
	defer func() { _ = rows.Close() }()

	var out []Installation
	for rows.Next() {
		var in Installation
		if err := rows.Scan(&in.ID, &in.AccountLogin, &in.Enabled, &in.Status, &in.Hidden); err != nil {
			return nil, fmt.Errorf("settings: read installation: %w", err)
		}
		out = append(out, in)
	}
	if err := rows.Err(); err != nil {
		return nil, fmt.Errorf("settings: list installations: %w", err)
	}

	return out, nil
}

// SaveInstallation adds an installation, or updates the account of the one
// with the same ID in place. A row that exists keeps its status and whether it
// is enabled. A blank Status means InstallationConnected, and a new suspended
// one starts disabled. It makes the settings row if there is none, since Get
// reads no installation without it.
func (s *Store) SaveInstallation(ctx context.Context, in Installation) error {
	if _, err := s.db.ExecContext(ctx,
		`INSERT OR IGNORE INTO settings (id, updated_at) VALUES (1, ?)`, time.Now().UTC()); err != nil {
		return fmt.Errorf("settings: save installation: %w", err)
	}

	return upsertInstallation(ctx, s.db, in)
}

func upsertInstallation(ctx context.Context, q queryer, in Installation) error {
	status := in.Status
	if status == "" {
		status = InstallationConnected
	}

	_, err := q.ExecContext(ctx, `
		INSERT INTO github_app_installations (installation_id, account_login, enabled, status, position)
		VALUES (?, ?, ?, ?, (SELECT COALESCE(MAX(position), 0) + 1 FROM github_app_installations))
		ON CONFLICT (installation_id) DO UPDATE SET
			account_login = excluded.account_login`,
		in.ID, in.AccountLogin, status != InstallationSuspended, status)
	if err != nil {
		return fmt.Errorf("settings: save installation: %w", err)
	}

	return nil
}

// InstallationSuspended is the status of an installation its owner suspended
// on GitHub. It is not enabled, so reads skip it until it is unsuspended.
const InstallationSuspended = "suspended"

// RemoveInstallation deletes an installation GitHub says is gone, and remembers
// it, so a list that still holds it doesn't bring it back. The saved
// single-ID column is cleared too when it holds the same ID, or the fallback
// in Get would read the removed installation again.
func (s *Store) RemoveInstallation(ctx context.Context, id int64) error {
	tx, err := s.db.BeginTx(ctx, nil)
	if err != nil {
		return fmt.Errorf("settings: remove installation: %w", err)
	}
	defer func() { _ = tx.Rollback() }()

	if err := deleteInstallation(ctx, tx, id); err != nil {
		return fmt.Errorf("settings: remove installation: %w", err)
	}
	if _, err := tx.ExecContext(ctx, `UPDATE settings SET github_app_installation_id = 0 WHERE github_app_installation_id = ?`, id); err != nil {
		return fmt.Errorf("settings: remove installation: %w", err)
	}
	if err := tx.Commit(); err != nil {
		return fmt.Errorf("settings: remove installation: %w", err)
	}

	return nil
}

// SetInstallationSuspended marks an installation suspended, which disables it,
// or lifts the suspension, which enables it again. An unknown ID changes
// nothing.
func (s *Store) SetInstallationSuspended(ctx context.Context, id int64, suspended bool) error {
	status := InstallationConnected
	if suspended {
		status = InstallationSuspended
	}

	_, err := s.db.ExecContext(ctx,
		`UPDATE github_app_installations SET enabled = ?, status = ? WHERE installation_id = ?`,
		!suspended, status, id)
	if err != nil {
		return fmt.Errorf("settings: suspend installation: %w", err)
	}

	return nil
}

// firstEnabledInstallation is the ID reads use, 0 when no row is enabled.
func firstEnabledInstallation(ctx context.Context, q queryer) (int64, error) {
	var id int64
	err := q.QueryRowContext(ctx, `
		SELECT installation_id FROM github_app_installations
		WHERE enabled = 1 ORDER BY position, installation_id LIMIT 1`).Scan(&id)
	if errors.Is(err, sql.ErrNoRows) {
		return 0, nil
	}
	if err != nil {
		return 0, fmt.Errorf("settings: read first installation: %w", err)
	}

	return id, nil
}

// syncSavedInstallation applies the single saved installation ID to the table:
// the first row becomes id, and any other row is left alone. It runs in Set's
// transaction. A save from a client goes through applyInstallationChange.
func syncSavedInstallation(ctx context.Context, q queryer, id int64) error {
	prev, err := firstEnabledInstallation(ctx, q)
	if err != nil {
		return err
	}
	if prev == id {
		return nil
	}
	if prev != 0 {
		if err := deleteInstallation(ctx, q, prev); err != nil {
			return fmt.Errorf("settings: replace installation: %w", err)
		}
	}
	if id == 0 {
		return nil
	}

	return promoteInstallation(ctx, q, id)
}

// InstallationChange is what one save asks of the saved installations: the ID
// the client last saw saved, and the one it sends now. A client can be behind
// what is saved, so only a difference between the two changes anything.
type InstallationChange struct {
	// Previous is the installation to remove when Next differs from it, 0 for
	// none.
	Previous int64
	// Next is added as the first one when it differs from Previous and isn't
	// saved yet, 0 for none.
	Next int64
	// NoNew refuses with ErrNewInstallation a change that would add one.
	NoNew bool
}

// ErrNewInstallation says a change would have added an installation although
// InstallationChange.NoNew was set.
var ErrNewInstallation = errors.New("settings: a new installation can't be saved")

// applyInstallationChange writes change to the table and answers the ID the old
// column should hold: the first enabled installation, or 0. An ID only that
// column holds, as an older release leaves it, gets a row first, so adding
// another doesn't lose it.
func applyInstallationChange(ctx context.Context, q queryer, change InstallationChange) (int64, error) {
	if err := keepColumnInstallation(ctx, q); err != nil {
		return 0, fmt.Errorf("settings: %w", err)
	}

	if change.Next != change.Previous {
		if err := replaceInstallation(ctx, q, change); err != nil {
			return 0, err
		}
	}

	return firstEnabledInstallation(ctx, q)
}

// keepColumnInstallation gives an ID only the old column holds a row.
func keepColumnInstallation(ctx context.Context, q queryer) error {
	if _, err := q.ExecContext(ctx, `
		INSERT INTO github_app_installations (installation_id, enabled, status, position)
		SELECT github_app_installation_id, 1, 'connected', 1 FROM settings
		WHERE github_app_installation_id != 0 AND NOT EXISTS (SELECT 1 FROM github_app_installations)`); err != nil {
		return fmt.Errorf("keep the saved installation: %w", err)
	}

	return nil
}

func replaceInstallation(ctx context.Context, q queryer, change InstallationChange) error {
	if err := deleteInstallation(ctx, q, change.Previous); err != nil {
		return fmt.Errorf("settings: remove installation: %w", err)
	}
	if change.Next == 0 {
		return nil
	}

	var saved bool
	if err := q.QueryRowContext(ctx,
		`SELECT EXISTS (SELECT 1 FROM github_app_installations WHERE installation_id = ?)`, change.Next).Scan(&saved); err != nil {
		return fmt.Errorf("settings: read installation: %w", err)
	}
	switch {
	case saved:
		return nil
	case change.NoNew:
		return ErrNewInstallation
	default:
		return promoteInstallation(ctx, q, change.Next)
	}
}

// promoteInstallation makes id the first row. A row that already exists keeps
// its account and status, since the settings form knows only the ID; a new one
// is added with neither. Either way it sorts ahead of every other row, so the
// ID the form saved is the one reads use.
func promoteInstallation(ctx context.Context, q queryer, id int64) error {
	_, err := q.ExecContext(ctx, `
		INSERT INTO github_app_installations (installation_id, account_login, enabled, status, position)
		VALUES (?, '', 1, ?, (SELECT COALESCE(MIN(position), 1) - 1 FROM github_app_installations))
		ON CONFLICT (installation_id) DO UPDATE SET
			position = (SELECT COALESCE(MIN(position), 1) - 1 FROM github_app_installations)`,
		id, InstallationConnected)
	if err != nil {
		return fmt.Errorf("settings: promote installation: %w", err)
	}

	return nil
}

// addInstallationHidden gives an installations table made before the owner
// could hide one the column, with every installation shown.
func (s *Store) addInstallationHidden(ctx context.Context) error {
	_, err := s.db.ExecContext(ctx, `ALTER TABLE github_app_installations ADD COLUMN hidden BOOLEAN NOT NULL DEFAULT 0`)
	if err != nil && !strings.Contains(err.Error(), "duplicate column name") {
		return fmt.Errorf("settings: add the installation hidden flag: %w", err)
	}

	return nil
}

// SetInstallationHidden hides an installation from the board, or shows it
// again, and says whether the ID is saved.
func (s *Store) SetInstallationHidden(ctx context.Context, id int64, hidden bool) (bool, error) {
	res, err := s.db.ExecContext(ctx,
		`UPDATE github_app_installations SET hidden = ? WHERE installation_id = ?`, hidden, id)
	if err != nil {
		return false, fmt.Errorf("settings: hide installation: %w", err)
	}

	n, err := res.RowsAffected()
	if err != nil {
		return false, fmt.Errorf("settings: hide installation: %w", err)
	}

	return n > 0, nil
}
