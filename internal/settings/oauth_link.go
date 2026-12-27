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
	// AvatarURL is where the account's picture is.
	AvatarURL string
	// ClientID is the public client the pair was granted to. Empty forgets any
	// stored one.
	ClientID string
	// Notifications is true when the sign-in asked for read:notification.
	Notifications bool
	Token         *oauth2.Token
}

// DropForgejoLinkWithoutClient removes a Forgejo link that no client id is on
// file for, and says whether there was one. The instance address stays.
func (s *Store) DropForgejoLinkWithoutClient(ctx context.Context) (bool, error) {
	res, err := s.db.ExecContext(ctx, `
		DELETE FROM oauth_tokens
		WHERE forge = ? AND NOT EXISTS (SELECT 1 FROM oauth_clients WHERE oauth_clients.forge = oauth_tokens.forge)`,
		forgejoForge)
	if err != nil {
		return false, fmt.Errorf("settings: drop oauth link: %w", err)
	}

	n, err := res.RowsAffected()
	if err != nil {
		return false, fmt.Errorf("settings: drop oauth link: %w", err)
	}

	return n > 0, nil
}

// SaveForgejoLink stores a sign-in and the settings that name its account in one
// transaction, so a failure leaves an earlier link exactly as it was. Of the
// settings it writes the Forgejo address and account name. Every other setting keeps
// what it holds.
func (s *Store) SaveForgejoLink(ctx context.Context, link ForgejoLink) error {
	tx, err := s.db.BeginTx(ctx, nil)
	if err != nil {
		return fmt.Errorf("settings: save oauth link: %w", err)
	}
	defer func() { _ = tx.Rollback() }()

	next := sealedToken{Instance: link.Instance, AccountID: link.AccountID, AvatarURL: link.AvatarURL, Token: link.Token}
	if err := s.keepSignIn(ctx, tx, forgejoForge, &next); err != nil {
		return fmt.Errorf("settings: save oauth link: %w", err)
	}
	if err := s.writeOAuthBlob(ctx, tx, forgejoForge, next); err != nil {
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

	if err := writeNotificationGrant(ctx, tx, link.Instance, link.ClientID, link.Notifications); err != nil {
		return err
	}

	if _, err := tx.ExecContext(ctx, `
		INSERT INTO settings (id, forgejo_url, forgejo_account, updated_at) VALUES (1, ?, ?, ?)
		ON CONFLICT (id) DO UPDATE SET
			forgejo_url = excluded.forgejo_url,
			forgejo_account = excluded.forgejo_account,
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
