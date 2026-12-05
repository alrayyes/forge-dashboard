package settings

import (
	"context"
	"database/sql"
	"errors"
	"fmt"
	"strings"
	"time"
)

// addGitHubAppWebhookRequested gives an App saved before the board could set its
// webhook the column, as "never asked".
func (s *Store) addGitHubAppWebhookRequested(ctx context.Context) error {
	_, err := s.db.ExecContext(ctx, `ALTER TABLE github_app ADD COLUMN webhook_requested INTEGER NOT NULL DEFAULT 0`)
	if err != nil && !strings.Contains(err.Error(), "duplicate column name") {
		return fmt.Errorf("settings: add the GitHub App webhook flag: %w", err)
	}

	return nil
}

// ErrEncryptionKeyMissing is what saving a secret answers on a store with no
// cipher. The message says what to set; it holds no secret.
var ErrEncryptionKeyMissing = errors.New("settings: set ENCRYPTION_KEY (a base64-encoded 32-byte key, for example from `openssl rand -base64 32`) before saving a GitHub App")

// ErrGitHubAppUnreadable is what reading the saved App answers when it is
// there but can't be opened: no ENCRYPTION_KEY, or not the key that sealed it.
// The cause is wrapped; it holds no secret. Removing the saved App recovers.
var ErrGitHubAppUnreadable = errors.New("settings: the saved GitHub App can't be read with this ENCRYPTION_KEY")

// githubAppSchema holds the one GitHub App saved from the UI. The client
// secret, private key and webhook secret are ciphertext; everything else is
// public by design.
const githubAppSchema = `
	CREATE TABLE IF NOT EXISTS github_app (
		id INTEGER PRIMARY KEY CHECK (id = 1),
		app_id INTEGER NOT NULL,
		client_id TEXT NOT NULL,
		slug TEXT NOT NULL DEFAULT '',
		name TEXT NOT NULL DEFAULT '',
		owner TEXT NOT NULL DEFAULT '',
		client_secret TEXT NOT NULL DEFAULT '',
		private_key TEXT NOT NULL DEFAULT '',
		webhook_secret TEXT NOT NULL DEFAULT '',
		webhook_requested INTEGER NOT NULL DEFAULT 0,
		updated_at TIMESTAMP NOT NULL
	);
`

// GitHubApp is a GitHub App saved in the board, which takes over from the
// server's GITHUB_APP_* variables.
type GitHubApp struct {
	ID       int64
	ClientID string
	// Slug, Name and Owner are what GitHub said about the App; empty when unknown.
	Slug, Name, Owner string
	// The three secrets are write-only: no API response, log line or error carries them.
	ClientSecret  string
	PrivateKeyPEM string
	WebhookSecret string
	// WebhookRequested is whether the board was asked to set the App's webhook.
	// With it true, an empty WebhookSecret means that did not work (yet).
	WebhookRequested bool
}

// CanSealSecrets says whether secrets can be stored: the store has a cipher.
func (s *Store) CanSealSecrets() bool { return s.cipher != nil }

// githubAppAAD binds each ciphertext to its column, so one copied into another
// column is refused instead of read.
func githubAppAAD(column string) string { return "github_app." + column }

// SaveGitHubApp replaces the saved App.
func (s *Store) SaveGitHubApp(ctx context.Context, app GitHubApp) error {
	if s.cipher == nil {
		return ErrEncryptionKeyMissing
	}

	secret, err := s.cipher.EncryptBound(app.ClientSecret, githubAppAAD("client_secret"))
	if err != nil {
		return fmt.Errorf("settings: seal github app: %w", err)
	}

	key, err := s.cipher.EncryptBound(app.PrivateKeyPEM, githubAppAAD("private_key"))
	if err != nil {
		return fmt.Errorf("settings: seal github app: %w", err)
	}

	hook, err := s.cipher.EncryptBound(app.WebhookSecret, githubAppAAD("webhook_secret"))
	if err != nil {
		return fmt.Errorf("settings: seal github app: %w", err)
	}

	_, err = s.db.ExecContext(ctx, `
		INSERT INTO github_app (id, app_id, client_id, slug, name, owner, client_secret, private_key, webhook_secret, webhook_requested, updated_at)
		VALUES (1, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
		ON CONFLICT (id) DO UPDATE SET
			app_id = excluded.app_id, client_id = excluded.client_id, slug = excluded.slug,
			name = excluded.name, owner = excluded.owner, client_secret = excluded.client_secret,
			private_key = excluded.private_key, webhook_secret = excluded.webhook_secret,
			webhook_requested = excluded.webhook_requested, updated_at = excluded.updated_at`,
		app.ID, app.ClientID, app.Slug, app.Name, app.Owner, secret, key, hook, app.WebhookRequested, time.Now().UTC())
	if err != nil {
		return fmt.Errorf("settings: save github app: %w", err)
	}

	return nil
}

// GitHubApp returns the saved App, and false when there is none.
func (s *Store) GitHubApp(ctx context.Context) (GitHubApp, bool, error) {
	var (
		app               GitHubApp
		secret, key, hook string
	)

	err := s.db.QueryRowContext(ctx, `
		SELECT app_id, client_id, slug, name, owner, client_secret, private_key, webhook_secret, webhook_requested
		FROM github_app WHERE id = 1`).
		Scan(&app.ID, &app.ClientID, &app.Slug, &app.Name, &app.Owner, &secret, &key, &hook, &app.WebhookRequested)
	if errors.Is(err, sql.ErrNoRows) {
		return GitHubApp{}, false, nil
	}

	if err != nil {
		return GitHubApp{}, false, fmt.Errorf("settings: read github app: %w", err)
	}

	if s.cipher == nil {
		return GitHubApp{}, false, fmt.Errorf("%w: %w", ErrGitHubAppUnreadable, ErrEncryptionKeyMissing)
	}

	for _, f := range []struct {
		column string
		sealed string
		into   *string
	}{
		{"client_secret", secret, &app.ClientSecret},
		{"private_key", key, &app.PrivateKeyPEM},
		{"webhook_secret", hook, &app.WebhookSecret},
	} {
		if *f.into, err = s.cipher.DecryptBound(f.sealed, githubAppAAD(f.column)); err != nil {
			return GitHubApp{}, false, fmt.Errorf("%w: column %s: %w", ErrGitHubAppUnreadable, f.column, err)
		}
	}

	return app, true, nil
}

// DeleteGitHubApp forgets the saved App. With none saved it does nothing.
func (s *Store) DeleteGitHubApp(ctx context.Context) error {
	if _, err := s.db.ExecContext(ctx, `DELETE FROM github_app WHERE id = 1`); err != nil {
		return fmt.Errorf("settings: delete github app: %w", err)
	}

	return nil
}

// ForgetGitHubAppGrants removes what the saved App's owner granted it: the
// linked GitHub account's token pair, the client id it was granted to and every
// installation. None of it works with another App. A pasted token, the
// username and the rest of the settings stay. nextAppID is the App the board
// runs as from now on (0 for none): what is stored is recorded as belonging to
// it, in the same transaction. One transaction, so a failure leaves it all in
// place.
func (s *Store) ForgetGitHubAppGrants(ctx context.Context, nextAppID int64) error {
	return s.inWriteTx(ctx, "forget github app grants", func(tx *sql.Tx) error {
		if err := forgetGitHubAppGrants(ctx, tx); err != nil {
			return err
		}

		return bindGitHubApp(ctx, tx, nextAppID)
	})
}

// DeleteGitHubAppAndGrants forgets the saved App and what it granted in one
// transaction, and records nextAppID as the App what is stored belongs to, as
// ForgetGitHubAppGrants does. Revoke the sign-in at GitHub first: this drops
// the token.
func (s *Store) DeleteGitHubAppAndGrants(ctx context.Context, nextAppID int64) error {
	return s.inWriteTx(ctx, "delete github app and its grants", func(tx *sql.Tx) error {
		if _, err := tx.ExecContext(ctx, `DELETE FROM github_app WHERE id = 1`); err != nil {
			return err //nolint:wrapcheck // inWriteTx names the step
		}

		if err := forgetGitHubAppGrants(ctx, tx); err != nil {
			return err
		}

		return bindGitHubApp(ctx, tx, nextAppID)
	})
}

func forgetGitHubAppGrants(ctx context.Context, tx *sql.Tx) error {
	for _, statement := range []struct {
		sql  string
		args []any
	}{
		{`DELETE FROM oauth_tokens WHERE forge = 'github'`, nil},
		{`DELETE FROM oauth_clients WHERE forge = 'github'`, nil},
		{`UPDATE settings SET github_app_installation_id = 0, updated_at = ?`, []any{time.Now().UTC()}},
		{`DELETE FROM github_app_installations`, nil},
		{`DELETE FROM github_app_known_installations`, nil},
		{`DELETE FROM github_app_listing`, nil},
	} {
		if _, err := tx.ExecContext(ctx, statement.sql, statement.args...); err != nil {
			return err //nolint:wrapcheck // inWriteTx names the step
		}
	}

	return nil
}
