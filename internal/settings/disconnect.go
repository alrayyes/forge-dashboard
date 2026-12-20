package settings

import (
	"context"
	"errors"
	"fmt"
	"time"
)

var errUnknownForge = errors.New("settings: unknown forge")

// DisconnectForge removes everything saved for forge, "github" or "forgejo":
// the OAuth token pair and client id, the pasted token, the account name, for
// Forgejo the instance address and for GitHub every App installation, plus the webhook fact counts, the dialog reads kept for it and its releases. It is one
// transaction, so a failure leaves it all in place. The other forge, the
// webhook token and secret and the rest of the settings stay, and no settings
// row is created.
func (s *Store) DisconnectForge(ctx context.Context, forge string) error {
	var statements []string
	switch forge {
	case "github":
		// The column goes too: Get falls back to it when no row is left.
		statements = []string{
			`UPDATE settings SET github_token = '', github_username = '', github_app_installation_id = 0, updated_at = ?`,
			`DELETE FROM github_app_installations`,
			// With the account gone, the next sign-in starts over.
			`DELETE FROM github_app_known_installations`,
			`DELETE FROM github_app_listing`,
		}
	case "forgejo":
		statements = []string{
			`UPDATE settings SET forgejo_url = '', forgejo_token = '', forgejo_username = '', updated_at = ?`,
		}
	default:
		return fmt.Errorf("%w: %q", errUnknownForge, forge)
	}

	tx, err := s.db.BeginTx(ctx, nil)
	if err != nil {
		return fmt.Errorf("settings: disconnect %s: %w", forge, err)
	}
	defer func() { _ = tx.Rollback() }()

	if _, err := tx.ExecContext(ctx, `DELETE FROM oauth_tokens WHERE forge = ?`, forge); err != nil {
		return fmt.Errorf("settings: disconnect %s: %w", forge, err)
	}
	if _, err := tx.ExecContext(ctx, `DELETE FROM webhook_fact_counts WHERE forge = ?`, forge); err != nil {
		return fmt.Errorf("settings: disconnect %s: %w", forge, err)
	}
	if _, err := tx.ExecContext(ctx, `DELETE FROM details_cache WHERE forge = ?`, forge); err != nil {
		return fmt.Errorf("settings: disconnect %s: %w", forge, err)
	}
	for _, statement := range []string{
		`DELETE FROM releases WHERE forge = ?`, `DELETE FROM release_reads WHERE forge = ?`,
	} {
		if _, err := tx.ExecContext(ctx, statement, forge); err != nil {
			return fmt.Errorf("settings: disconnect %s: %w", forge, err)
		}
	}
	if err := removeOAuthClientID(ctx, tx, forge); err != nil {
		return fmt.Errorf("settings: disconnect %s: %w", forge, err)
	}
	if _, err := tx.ExecContext(ctx, statements[0], time.Now().UTC()); err != nil {
		return fmt.Errorf("settings: disconnect %s: %w", forge, err)
	}
	for _, statement := range statements[1:] {
		if _, err := tx.ExecContext(ctx, statement); err != nil {
			return fmt.Errorf("settings: disconnect %s: %w", forge, err)
		}
	}

	if err := tx.Commit(); err != nil {
		return fmt.Errorf("settings: disconnect %s: %w", forge, err)
	}

	return nil
}
