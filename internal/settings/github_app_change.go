package settings

import (
	"context"
	"database/sql"
	"errors"
	"fmt"
	"time"
)

// githubAppBindingSchema records which App ID the stored sign-in and
// installations belong to: the app the board last started with. It holds an ID
// and nothing secret. No row means a database from before this was recorded,
// where the app of a sign-in can't be told.
const githubAppBindingSchema = `
	CREATE TABLE IF NOT EXISTS github_app_binding (
		id INTEGER PRIMARY KEY CHECK (id = 1),
		app_id INTEGER NOT NULL
	);
`

// forgetSignIn removes what belonged to the app that was in effect: the linked
// sign-in and its client id, every installation and what is known of them. The
// pasted token, the username, the per-repository choices, the webhook token and
// secret and the passkeys stay, and no settings row is created.
func forgetSignIn(ctx context.Context, tx *sql.Tx) error {
	for _, statement := range []string{
		`DELETE FROM oauth_tokens WHERE forge = 'github'`,
		`DELETE FROM oauth_clients WHERE forge = 'github'`,
		`DELETE FROM github_app_installations`,
		// With the account gone, the next sign-in starts over.
		`DELETE FROM github_app_known_installations`,
		`DELETE FROM github_app_listing`,
	} {
		if _, err := tx.ExecContext(ctx, statement); err != nil {
			return fmt.Errorf("forget the sign-in: %w", err)
		}
	}

	// The column goes too: Get falls back to it when no row is left.
	if _, err := tx.ExecContext(ctx,
		`UPDATE settings SET github_app_installation_id = 0, updated_at = ?`, time.Now().UTC()); err != nil {
		return fmt.Errorf("forget the sign-in: %w", err)
	}

	return nil
}

// ForgetGitHubSignIn removes the linked GitHub sign-in and every installation,
// as when the App they belong to is gone. It is one transaction. Nothing is
// asked of GitHub, so revoking the grant is the caller's, and first.
func (s *Store) ForgetGitHubSignIn(ctx context.Context) error {
	return s.inWriteTx(ctx, "forget the GitHub sign-in", func(tx *sql.Tx) error {
		return forgetSignIn(ctx, tx)
	})
}

// RemoveGitHubAppForgettingSignIn removes the saved App and what belonged to
// the old one, in one transaction, so a failure leaves both in place.
func (s *Store) RemoveGitHubAppForgettingSignIn(ctx context.Context) error {
	return s.inWriteTx(ctx, "remove the GitHub App", func(tx *sql.Tx) error {
		if err := forgetSignIn(ctx, tx); err != nil {
			return err
		}

		if _, err := tx.ExecContext(ctx, `DELETE FROM github_app WHERE id = 1`); err != nil {
			return fmt.Errorf("remove the saved app: %w", err)
		}

		return nil
	})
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

// ReconcileGitHubApp is run at start-up with the ID of the App the board now
// runs as. When the sign-in and installations were recorded under another App,
// it forgets them and records this one, and says so. A first start (nothing
// recorded yet) can't tell, so it records the ID and keeps everything. With no
// App in effect (appID 0) it changes nothing: an unreadable saved app looks the
// same, and must not cost the sign-in.
func (s *Store) ReconcileGitHubApp(ctx context.Context, appID int64) (forgot bool, err error) {
	if appID == 0 {
		return false, nil
	}

	err = s.inWriteTx(ctx, "reconcile the GitHub App", func(tx *sql.Tx) error {
		bound, known, err := boundGitHubApp(ctx, tx)
		if err != nil {
			return err
		}

		if known && bound == appID {
			return nil
		}

		if known {
			if err := forgetSignIn(ctx, tx); err != nil {
				return err
			}

			forgot = true
		}

		if _, err = tx.ExecContext(ctx, `
			INSERT INTO github_app_binding (id, app_id) VALUES (1, ?)
			ON CONFLICT (id) DO UPDATE SET app_id = excluded.app_id`, appID); err != nil {
			return fmt.Errorf("record the app: %w", err)
		}

		return nil
	})
	if err != nil {
		return false, err
	}

	return forgot, nil
}
