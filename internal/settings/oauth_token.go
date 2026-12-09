package settings

import (
	"context"
	"database/sql"
	"encoding/json"
	"errors"
	"fmt"
	"strings"

	"golang.org/x/oauth2"
)

// oauthTokensSchema holds the token pair each OAuth connection (#3951) was
// granted, one row per forge. The whole pair is one encrypted blob, so a
// rotated refresh token and its new access token are written by a single
// statement and can't be left half updated.
//
//nolint:gosec // G101: a table definition, not a credential.
const oauthTokensSchema = `
	CREATE TABLE IF NOT EXISTS oauth_tokens (
		forge TEXT PRIMARY KEY,
		token TEXT NOT NULL,
		updated_at TIMESTAMP NOT NULL,
		needs_sign_in INTEGER NOT NULL DEFAULT 0
	);
`

// addOAuthNeedsSignIn gives a link saved before the board noticed rejected
// refreshes the column, as "still working".
func (s *Store) addOAuthNeedsSignIn(ctx context.Context) error {
	_, err := s.db.ExecContext(ctx, `ALTER TABLE oauth_tokens ADD COLUMN needs_sign_in INTEGER NOT NULL DEFAULT 0`)
	if err != nil && !strings.Contains(err.Error(), "duplicate column name") {
		return fmt.Errorf("settings: add the OAuth needs-sign-in flag: %w", err)
	}

	return nil
}

// MarkOAuthNeedsSignIn records that the forge rejected the link's refresh
// token, so only a new sign-in can revive it. It never creates a link, and
// saving a new pair clears it.
func (s *Store) MarkOAuthNeedsSignIn(ctx context.Context, forge string) error {
	if _, err := s.db.ExecContext(ctx, `UPDATE oauth_tokens SET needs_sign_in = 1 WHERE forge = ?`, forge); err != nil {
		return fmt.Errorf("settings: mark oauth token rejected: %w", err)
	}

	return nil
}

// OAuthNeedsSignIn reports whether forge's link is on file but its refresh
// token was rejected. False when it is not linked.
func (s *Store) OAuthNeedsSignIn(ctx context.Context, forge string) (bool, error) {
	var flag int

	err := s.db.QueryRowContext(ctx, `SELECT needs_sign_in FROM oauth_tokens WHERE forge = ?`, forge).Scan(&flag)
	if errors.Is(err, sql.ErrNoRows) {
		return false, nil
	}

	if err != nil {
		return false, fmt.Errorf("settings: read oauth token state: %w", err)
	}

	return flag != 0, nil
}

// SaveOAuthToken stores the token pair for forge, encrypted, replacing any
// earlier pair in one statement. GitHub rotates the refresh token on every
// refresh, so callers save the new pair as soon as they get it.
//
// instance is the address of the forge that granted the pair. It is sealed
// with the pair, so a token can only ever be read back together with the host
// it belongs to, and the whole blob is bound to forge, so it can't be moved to
// another row.
func (s *Store) SaveOAuthToken(ctx context.Context, forge, instance string, token *oauth2.Token) error {
	return s.writeOAuthToken(ctx, s.db, forge, instance, token)
}

func (s *Store) writeOAuthToken(ctx context.Context, q queryer, forge, instance string, token *oauth2.Token) error {
	// The pair is sealed by the cipher below before it reaches the database.
	raw, err := json.Marshal(sealedToken{Instance: instance, Token: token})
	if err != nil {
		return fmt.Errorf("settings: encode oauth token: %w", err)
	}

	sealed, err := s.cipher.EncryptBound(string(raw), oauthAAD(forge))
	if err != nil {
		return err
	}

	_, err = q.ExecContext(ctx, `
		INSERT INTO oauth_tokens (forge, token, updated_at, needs_sign_in) VALUES (?, ?, CURRENT_TIMESTAMP, 0)
		ON CONFLICT (forge) DO UPDATE SET token = excluded.token, updated_at = excluded.updated_at, needs_sign_in = 0`,
		forge, sealed,
	)
	if err != nil {
		return fmt.Errorf("settings: save oauth token: %w", err)
	}

	return nil
}

// OAuthToken returns the decrypted token pair for forge and the instance that
// granted it, or ErrNotFound when the forge was never linked.
func (s *Store) OAuthToken(ctx context.Context, forge string) (string, *oauth2.Token, error) {
	var sealed string

	err := s.db.QueryRowContext(ctx, `SELECT token FROM oauth_tokens WHERE forge = ?`, forge).Scan(&sealed)
	if errors.Is(err, sql.ErrNoRows) {
		return "", nil, ErrNotFound
	}

	if err != nil {
		return "", nil, fmt.Errorf("settings: read oauth token: %w", err)
	}

	raw, err := s.cipher.DecryptBound(sealed, oauthAAD(forge))
	if err != nil {
		return "", nil, err
	}

	var blob sealedToken
	if err := json.Unmarshal([]byte(raw), &blob); err != nil || blob.Token == nil {
		return "", nil, fmt.Errorf("settings: decode oauth token: %w", errBadOAuthBlob)
	}

	return blob.Instance, blob.Token, nil
}

// sealedToken is what the encrypted column holds.
type sealedToken struct {
	Instance string        `json:"instance"`
	Token    *oauth2.Token `json:"token"`
}

var errBadOAuthBlob = errors.New("unexpected content")

func oauthAAD(forge string) string { return "oauth_tokens:" + forge }

// DeleteOAuthToken unlinks forge by removing its token pair.
func (s *Store) DeleteOAuthToken(ctx context.Context, forge string) error {
	if _, err := s.db.ExecContext(ctx, `DELETE FROM oauth_tokens WHERE forge = ?`, forge); err != nil {
		return fmt.Errorf("settings: delete oauth token: %w", err)
	}

	return nil
}

// HasOAuthToken reports whether forge is linked, without decrypting anything.
func (s *Store) HasOAuthToken(ctx context.Context, forge string) (bool, error) {
	return hasOAuthToken(ctx, s.db, forge)
}

func hasOAuthToken(ctx context.Context, q queryer, forge string) (bool, error) {
	var one int

	err := q.QueryRowContext(ctx, `SELECT 1 FROM oauth_tokens WHERE forge = ?`, forge).Scan(&one)
	if errors.Is(err, sql.ErrNoRows) {
		return false, nil
	}

	if err != nil {
		return false, fmt.Errorf("settings: check oauth token: %w", err)
	}

	return true, nil
}
