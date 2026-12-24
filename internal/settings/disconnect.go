package settings

import (
	"context"
	"errors"
	"fmt"
	"time"
)

var errUnknownForge = errors.New("settings: unknown forge")

// DisconnectForge removes what signing in to forge, "github" or "forgejo",
// saved: the OAuth token pair, the account name, for GitHub the client id and every
// App installation, plus the webhook fact counts, the dialog reads kept for it and its releases. Forgejo's
// instance address and client id stay, since the owner typed both and signing
// in again needs them. It is one transaction, so a failure leaves it all in
// place. The other forge, the webhook token and secret and the rest of the
// settings stay, and no settings row is created. A link that is the only way
// in stays too: ErrLastWayIn.
func (s *Store) DisconnectForge(ctx context.Context, forge string) error {
	return s.disconnectForge(ctx, forge, false)
}

// DisconnectForgeWithoutPasskey is DisconnectForge for a session that began
// with a forge sign-in: it also refuses, with ErrPasskeyRequired, once a
// passkey is registered. The check and the delete are one transaction.
func (s *Store) DisconnectForgeWithoutPasskey(ctx context.Context, forge string) error {
	return s.disconnectForge(ctx, forge, true)
}

func (s *Store) disconnectForge(ctx context.Context, forge string, forgeSession bool) error {
	var statements []string
	switch forge {
	case "github":
		statements = []string{
			`UPDATE settings SET updated_at = ?`,
			`DELETE FROM github_app_installations`,
			// With the account gone, the next sign-in starts over.
			`DELETE FROM github_app_known_installations`,
			`DELETE FROM github_app_listing`,
		}
	case "forgejo":
		statements = []string{
			`UPDATE settings SET forgejo_account = '', updated_at = ?`,
		}
	default:
		return fmt.Errorf("%w: %q", errUnknownForge, forge)
	}

	tx, err := s.db.BeginTx(ctx, nil)
	if err != nil {
		return fmt.Errorf("settings: disconnect %s: %w", forge, err)
	}
	defer func() { _ = tx.Rollback() }()

	if err := s.mayDisconnect(ctx, tx, forge, forgeSession); err != nil {
		return fmt.Errorf("settings: disconnect %s: %w", forge, err)
	}

	for _, statement := range []string{
		`DELETE FROM oauth_tokens WHERE forge = ?`, `DELETE FROM webhook_fact_counts WHERE forge = ?`,
		`DELETE FROM details_cache WHERE forge = ?`, `DELETE FROM releases WHERE forge = ?`,
		`DELETE FROM release_reads WHERE forge = ?`, `DELETE FROM push_mirror_failures WHERE forge = ?`, `DELETE FROM release_delivered WHERE forge = ?`,
		`DELETE FROM milestones WHERE forge = ?`, `DELETE FROM milestone_reads WHERE forge = ?`, `DELETE FROM milestone_delivered WHERE forge = ?`,
	} {
		if _, err := tx.ExecContext(ctx, statement, forge); err != nil {
			return fmt.Errorf("settings: disconnect %s: %w", forge, err)
		}
	}
	if forge == "github" {
		if err := removeOAuthClientID(ctx, tx, forge); err != nil {
			return fmt.Errorf("settings: disconnect %s: %w", forge, err)
		}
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
