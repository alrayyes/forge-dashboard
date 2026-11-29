package settings

import (
	"context"
	"fmt"

	"golang.org/x/oauth2"
)

// OAuthLink is a finished sign-in to store.
type OAuthLink struct {
	Forge    string
	Instance string
	// ClientID is the public client the pair was granted to. Empty forgets any
	// stored one.
	ClientID string
	Token    *oauth2.Token
}

// SaveOAuthLink stores a sign-in and the settings that name its account in one
// transaction, so a failure leaves an earlier link exactly as it was.
func (s *Store) SaveOAuthLink(ctx context.Context, link OAuthLink, c Credentials) error {
	tx, err := s.db.BeginTx(ctx, nil)
	if err != nil {
		return fmt.Errorf("settings: save oauth link: %w", err)
	}
	defer func() { _ = tx.Rollback() }()

	// A write goes first, taking SQLite's write lock before anything is read.
	if err := s.writeOAuthToken(ctx, tx, link.Forge, link.Instance, link.Token); err != nil {
		return err
	}

	writeClient := removeOAuthClientID
	if link.ClientID != "" {
		writeClient = func(ctx context.Context, q queryer, forge string) error {
			return writeOAuthClientID(ctx, q, forge, link.ClientID)
		}
	}

	if err := writeClient(ctx, tx, link.Forge); err != nil {
		return err
	}

	if err := s.writeCredentials(ctx, tx, c); err != nil {
		return err
	}

	if err := tx.Commit(); err != nil {
		return fmt.Errorf("settings: save oauth link: %w", err)
	}

	return nil
}
