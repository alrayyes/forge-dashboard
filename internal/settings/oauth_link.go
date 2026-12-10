package settings

import (
	"context"
	"fmt"
	"time"

	"golang.org/x/oauth2"
)

// ForgejoLink is a finished Forgejo sign-in to store.
type ForgejoLink struct {
	Instance string
	// Account is the name of the signed-in account.
	Account string
	// AccountID is the immutable id of the account on the instance.
	AccountID int64
	// ClientID is the public client the pair was granted to. Empty forgets any
	// stored one.
	ClientID string
	Token    *oauth2.Token
}

// SaveForgejoLink stores a sign-in and the settings that name its account in one
// transaction, so a failure leaves an earlier link exactly as it was. Of the
// settings it writes the Forgejo address and username, and clears a pasted token
// saved for another instance. Every other setting keeps what it holds.
func (s *Store) SaveForgejoLink(ctx context.Context, link ForgejoLink) error {
	tx, err := s.db.BeginTx(ctx, nil)
	if err != nil {
		return fmt.Errorf("settings: save oauth link: %w", err)
	}
	defer func() { _ = tx.Rollback() }()

	if err := s.writeOAuthBlob(ctx, tx, forgejoForge, sealedToken{Instance: link.Instance, AccountID: link.AccountID, Token: link.Token}); err != nil {
		return err
	}

	writeClient := removeOAuthClientID
	if link.ClientID != "" {
		writeClient = func(ctx context.Context, q queryer, forge string) error {
			return writeOAuthClientID(ctx, q, forge, link.ClientID)
		}
	}

	if err := writeClient(ctx, tx, forgejoForge); err != nil {
		return err
	}

	// A pasted token was issued by the instance saved with it. Pointing the
	// settings at another one would pair that token with a host it was never
	// meant for, and send it there once the link is gone. The right-hand sides
	// all read the row as it was.
	if _, err := tx.ExecContext(ctx, `
		INSERT INTO settings (id, forgejo_url, forgejo_username, updated_at) VALUES (1, ?, ?, ?)
		ON CONFLICT (id) DO UPDATE SET
			forgejo_token = CASE
				WHEN rtrim(settings.forgejo_url, '/') = rtrim(excluded.forgejo_url, '/') THEN settings.forgejo_token
				ELSE '' END,
			forgejo_url = excluded.forgejo_url,
			forgejo_username = excluded.forgejo_username,
			updated_at = excluded.updated_at`,
		link.Instance, link.Account, time.Now().UTC()); err != nil {
		return fmt.Errorf("settings: save oauth link: %w", err)
	}

	if err := moveForgejoChoices(ctx, tx, link.Instance); err != nil {
		return err
	}

	if err := tx.Commit(); err != nil {
		return fmt.Errorf("settings: save oauth link: %w", err)
	}

	return nil
}
