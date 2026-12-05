package settings

import (
	"context"
	"database/sql"
	"errors"
	"fmt"
)

// githubAppBindingSchema records which App ID the stored sign-in and
// installations belong to: the app the board last ran with. It holds an ID and
// nothing secret. No row means a database from before this was recorded, or no
// app yet, where the app of a sign-in can't be told.
const githubAppBindingSchema = `
	CREATE TABLE IF NOT EXISTS github_app_binding (
		id INTEGER PRIMARY KEY CHECK (id = 1),
		app_id INTEGER NOT NULL
	);
`

// bindGitHubApp records the App ID that what is stored belongs to. With no app
// (0) the record is cleared, as at a first start.
func bindGitHubApp(ctx context.Context, tx *sql.Tx, appID int64) error {
	statement, args := `DELETE FROM github_app_binding WHERE id = 1`, []any{}
	if appID != 0 {
		statement, args = `
			INSERT INTO github_app_binding (id, app_id) VALUES (1, ?)
			ON CONFLICT (id) DO UPDATE SET app_id = excluded.app_id`, []any{appID}
	}

	if _, err := tx.ExecContext(ctx, statement, args...); err != nil {
		return fmt.Errorf("record the app: %w", err)
	}

	return nil
}

// BoundGitHubApp returns the App ID the stored sign-in and installations were
// recorded under, and false when none was recorded.
func (s *Store) BoundGitHubApp(ctx context.Context) (int64, bool, error) {
	return boundGitHubApp(ctx, s.db)
}

func boundGitHubApp(ctx context.Context, q queryer) (int64, bool, error) {
	var id int64

	err := q.QueryRowContext(ctx, `SELECT app_id FROM github_app_binding WHERE id = 1`).Scan(&id)
	if errors.Is(err, sql.ErrNoRows) {
		return 0, false, nil
	}

	if err != nil {
		return 0, false, fmt.Errorf("settings: read the recorded GitHub App: %w", err)
	}

	return id, true, nil
}

// GitHubAppReconcile is what ReconcileGitHubApp did.
type GitHubAppReconcile struct {
	// Forgot is true when a sign-in was recorded under another App, so it and
	// the installations were removed.
	Forgot bool
	// Unchecked is true at a first start (no App recorded yet) with a sign-in
	// stored: it was kept, though nothing says which App it belongs to.
	Unchecked bool
}

// ReconcileGitHubApp is run at start-up with the ID of the App the board now
// runs as. When the sign-in and installations were recorded under another App,
// it forgets them and records this one. A first start (nothing recorded yet)
// can't tell, so it records the ID and keeps everything, and says what it kept.
// With no App in effect (appID 0) it changes nothing and never records "no
// app": an unreadable saved app looks the same, and must not cost the sign-in.
func (s *Store) ReconcileGitHubApp(ctx context.Context, appID int64) (GitHubAppReconcile, error) {
	var result GitHubAppReconcile

	if appID == 0 {
		return result, nil
	}

	err := s.inWriteTx(ctx, "reconcile the GitHub App", func(tx *sql.Tx) error {
		result = GitHubAppReconcile{}

		bound, known, err := boundGitHubApp(ctx, tx)
		if err != nil {
			return err
		}

		if known && bound == appID {
			return nil
		}

		var linked int
		if err := tx.QueryRowContext(ctx, `SELECT COUNT(*) FROM oauth_tokens WHERE forge = 'github'`).Scan(&linked); err != nil {
			return fmt.Errorf("settings: read the stored GitHub sign-in: %w", err)
		}

		if known {
			result.Forgot = linked > 0
			if err := forgetGitHubAppGrants(ctx, tx); err != nil {
				return err
			}
		} else {
			result.Unchecked = linked > 0
		}

		return bindGitHubApp(ctx, tx, appID)
	})
	if err != nil {
		return GitHubAppReconcile{}, err
	}

	return result, nil
}
