package settings

import (
	"context"
	"database/sql"
	"fmt"
	"slices"
	"time"
)

// pushMirrorFailuresSchema remembers when the dashboard first saw each push
// mirror fail, since the forge only says when it last tried. It holds no
// address and no error text: a mirror's address can carry the name and
// password it signs in with, so nothing of it is kept.
const pushMirrorFailuresSchema = `
	CREATE TABLE IF NOT EXISTS push_mirror_failures (
		forge TEXT NOT NULL,
		repo_full_name TEXT NOT NULL,
		mirror TEXT NOT NULL,
		first_seen TIMESTAMP NOT NULL,
		PRIMARY KEY (forge, repo_full_name, mirror)
	);
`

// ReconcilePushMirrors records which of a repository's push mirrors were
// failing at now. A mirror seen failing before keeps its first date, one seen
// for the first time gets now, and one no longer failing is forgotten. It
// answers with the first date of each failing mirror. Other repositories' rows
// stay as they are.
func (s *Store) ReconcilePushMirrors(ctx context.Context, forge, repo string, failing []string, now time.Time) (map[string]time.Time, error) {
	var since map[string]time.Time
	err := s.inWriteTx(ctx, "reconcile push mirrors", func(tx *sql.Tx) error {
		if err := forgetRecoveredMirrors(ctx, tx, forge, repo, failing); err != nil {
			return err
		}
		for _, name := range failing {
			if _, err := tx.ExecContext(ctx, `INSERT OR IGNORE INTO push_mirror_failures (forge, repo_full_name, mirror, first_seen) VALUES (?, ?, ?, ?)`, forge, repo, name, now.UTC()); err != nil {
				return fmt.Errorf("settings: remember failing push mirror: %w", err)
			}
		}
		var err error
		since, err = firstSeenMirrors(ctx, tx, forge, repo)

		return err
	})
	if err != nil {
		return nil, err
	}

	return since, nil
}

// forgetRecoveredMirrors deletes the repository's rows for mirrors not in failing.
func forgetRecoveredMirrors(ctx context.Context, tx *sql.Tx, forge, repo string, failing []string) error {
	known, err := firstSeenMirrors(ctx, tx, forge, repo)
	if err != nil {
		return err
	}
	for name := range known {
		if slices.Contains(failing, name) {
			continue
		}
		if _, err := tx.ExecContext(ctx, `DELETE FROM push_mirror_failures WHERE forge = ? AND repo_full_name = ? AND mirror = ?`, forge, repo, name); err != nil {
			return fmt.Errorf("settings: forget recovered push mirror: %w", err)
		}
	}

	return nil
}

func firstSeenMirrors(ctx context.Context, tx *sql.Tx, forge, repo string) (map[string]time.Time, error) {
	rows, err := tx.QueryContext(ctx, `SELECT mirror, first_seen FROM push_mirror_failures WHERE forge = ? AND repo_full_name = ?`, forge, repo)
	if err != nil {
		return nil, fmt.Errorf("settings: read failing push mirrors: %w", err)
	}
	defer func() { _ = rows.Close() }()
	since := map[string]time.Time{}
	for rows.Next() {
		var name string
		var first time.Time
		if err := rows.Scan(&name, &first); err != nil {
			return nil, fmt.Errorf("settings: scan failing push mirrors: %w", err)
		}
		since[name] = first
	}
	if err := rows.Err(); err != nil {
		return nil, fmt.Errorf("settings: read failing push mirrors: %w", err)
	}

	return since, nil
}
