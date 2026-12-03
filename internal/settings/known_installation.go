package settings

import (
	"context"
	"database/sql"
	"fmt"
	"time"
)

// knownInstallationsSchema is what tells a newly approved installation from one
// removed here (#4585). github_app_known_installations holds every ID GitHub has
// listed for the linked account or that was removed here, saved or not.
// github_app_listing holds a row once a listing has been recorded: before that
// an unsaved ID could be either, as in a database an earlier release left.
const knownInstallationsSchema = `
	CREATE TABLE IF NOT EXISTS github_app_known_installations (
		installation_id INTEGER PRIMARY KEY
	);
	CREATE TABLE IF NOT EXISTS github_app_listing (
		id INTEGER PRIMARY KEY CHECK (id = 1)
	);
`

// RecordListedInstallations remembers ids as listed, for a caller that has saved
// what it wanted of them itself.
func (s *Store) RecordListedInstallations(ctx context.Context, ids []int64) error {
	return s.inWriteTx(ctx, "record listed installations", func(tx *sql.Tx) error {
		return recordListing(ctx, tx, ids)
	})
}

// AddNewlyListedInstallations saves, after the ones there are, each listed
// installation that is neither saved nor known, and remembers them all. The
// first listing ever recorded saves none. It is one transaction, so a removal
// lands either before it, and is known, or after it. It says whether it added
// any.
func (s *Store) AddNewlyListedInstallations(ctx context.Context, listed []Installation) (bool, error) {
	added := false
	err := s.inWriteTx(ctx, "add newly listed installations", func(tx *sql.Tx) error {
		var recorded bool
		if err := tx.QueryRowContext(ctx, `SELECT EXISTS (SELECT 1 FROM github_app_listing)`).Scan(&recorded); err != nil {
			return fmt.Errorf("read the listing: %w", err)
		}

		ids := make([]int64, 0, len(listed))
		for _, in := range listed {
			ids = append(ids, in.ID)
		}
		if recorded {
			var err error
			if added, err = addUnknownInstallations(ctx, tx, listed); err != nil {
				return err
			}
		}

		return recordListing(ctx, tx, ids)
	})
	if err != nil {
		return false, err
	}

	return added, nil
}

// addUnknownInstallations saves each listed installation that is neither saved
// nor known, and says whether there was one.
func addUnknownInstallations(ctx context.Context, q queryer, listed []Installation) (bool, error) {
	added := false
	for _, in := range listed {
		unknown, err := isUnknownInstallation(ctx, q, in.ID)
		if err != nil {
			return false, err
		}
		if !unknown {
			continue
		}
		if err := addInstallation(ctx, q, in); err != nil {
			return false, err
		}
		added = true
	}

	return added, nil
}

// inWriteTx runs do in a transaction that holds SQLite's write lock before
// anything is read.
func (s *Store) inWriteTx(ctx context.Context, what string, do func(*sql.Tx) error) error {
	tx, err := s.db.BeginTx(ctx, nil)
	if err != nil {
		return fmt.Errorf("settings: %s: %w", what, err)
	}
	defer func() { _ = tx.Rollback() }()

	// It takes the lock even when there is no row for it to match.
	if _, err := tx.ExecContext(ctx, `UPDATE settings SET id = id`); err != nil {
		return fmt.Errorf("settings: %s: %w", what, err)
	}
	if err := do(tx); err != nil {
		return fmt.Errorf("settings: %s: %w", what, err)
	}
	if err := tx.Commit(); err != nil {
		return fmt.Errorf("settings: %s: %w", what, err)
	}

	return nil
}

func isUnknownInstallation(ctx context.Context, q queryer, id int64) (bool, error) {
	var unknown bool
	err := q.QueryRowContext(ctx, `
		SELECT NOT EXISTS (SELECT 1 FROM github_app_known_installations WHERE installation_id = ?1)
			AND NOT EXISTS (SELECT 1 FROM github_app_installations WHERE installation_id = ?1)
			AND NOT EXISTS (SELECT 1 FROM settings WHERE github_app_installation_id = ?1)`, id).Scan(&unknown)
	if err != nil {
		return false, fmt.Errorf("look up installation: %w", err)
	}

	return unknown, nil
}

// addInstallation makes the settings row if there is none, and keeps an ID only
// the old column holds, before it adds in.
func addInstallation(ctx context.Context, q queryer, in Installation) error {
	if _, err := q.ExecContext(ctx,
		`INSERT OR IGNORE INTO settings (id, updated_at) VALUES (1, ?)`, time.Now().UTC()); err != nil {
		return fmt.Errorf("make the settings row: %w", err)
	}
	if err := keepColumnInstallation(ctx, q); err != nil {
		return err
	}

	return upsertInstallation(ctx, q, in)
}

func recordListing(ctx context.Context, q queryer, ids []int64) error {
	for _, id := range ids {
		if _, err := q.ExecContext(ctx,
			`INSERT OR IGNORE INTO github_app_known_installations (installation_id) VALUES (?)`, id); err != nil {
			return fmt.Errorf("remember installation: %w", err)
		}
	}
	if _, err := q.ExecContext(ctx, `INSERT OR IGNORE INTO github_app_listing (id) VALUES (1)`); err != nil {
		return fmt.Errorf("record the listing: %w", err)
	}

	return nil
}

// deleteInstallation removes id's row and remembers it, so that a later listing
// doesn't save it again.
func deleteInstallation(ctx context.Context, q queryer, id int64) error {
	if _, err := q.ExecContext(ctx, `
		INSERT OR IGNORE INTO github_app_known_installations (installation_id)
		SELECT installation_id FROM github_app_installations WHERE installation_id = ?`, id); err != nil {
		return fmt.Errorf("remember installation: %w", err)
	}
	if _, err := q.ExecContext(ctx, `DELETE FROM github_app_installations WHERE installation_id = ?`, id); err != nil {
		return fmt.Errorf("delete installation: %w", err)
	}

	return nil
}
