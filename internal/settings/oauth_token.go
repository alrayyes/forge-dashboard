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
		needs_sign_in INTEGER NOT NULL DEFAULT 0,
		sign_in_revoked INTEGER NOT NULL DEFAULT 0
	);
`

// keepSignInRevoked adds the revocation column to a database made before it
// existed. No link in one has been revoked.
func (s *Store) keepSignInRevoked(ctx context.Context) error {
	var has int
	err := s.db.QueryRowContext(ctx, `SELECT COUNT(*) FROM pragma_table_info('oauth_tokens') WHERE name = 'sign_in_revoked'`).Scan(&has)
	if err != nil {
		return fmt.Errorf("settings: look for the sign-in revocation: %w", err)
	}
	if has > 0 {
		return nil
	}
	if _, err := s.db.ExecContext(ctx, `ALTER TABLE oauth_tokens ADD COLUMN sign_in_revoked INTEGER NOT NULL DEFAULT 0`); err != nil {
		return fmt.Errorf("settings: add the sign-in revocation: %w", err)
	}

	return nil
}

// RevokeSignIns turns forge sign-in off for every link inside tx, keeping the
// links and their tokens. It is for a passkey reset, which has no cipher to
// reseal the links with. Only turning sign-in on again lifts it.
func (s *Store) RevokeSignIns(ctx context.Context, tx *sql.Tx) error {
	if _, err := tx.ExecContext(ctx, `UPDATE oauth_tokens SET sign_in_revoked = 1`); err != nil {
		return fmt.Errorf("settings: revoke forge sign-in: %w", err)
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

// SaveOAuthToken stores the refreshed token pair for forge, encrypted,
// replacing any earlier pair in one statement. GitHub rotates the refresh
// token on every refresh, so callers save the new pair as soon as they get it.
// The account id recorded with the link stays as it was.
//
// instance is the address of the forge that granted the pair. It is sealed
// with the pair, so a token can only ever be read back together with the host
// it belongs to, and the whole blob is bound to forge, so it can't be moved to
// another row.
func (s *Store) SaveOAuthToken(ctx context.Context, forge, instance string, token *oauth2.Token) error {
	tx, err := s.db.BeginTx(ctx, nil)
	if err != nil {
		return fmt.Errorf("settings: save oauth token: %w", err)
	}
	defer func() { _ = tx.Rollback() }()

	next := sealedToken{Instance: instance, Token: token}

	// A row that can't be read or opened carries no id or opt-in worth keeping.
	if blob, err := s.readOAuthBlob(ctx, tx, forge); err == nil && sameInstance(blob.Instance, instance) {
		next.AccountID, next.AvatarURL, next.SignIn = blob.AccountID, blob.AvatarURL, blob.SignIn
	}

	if err := s.writeOAuthBlob(ctx, tx, forge, next); err != nil {
		return err
	}

	if err := tx.Commit(); err != nil {
		return fmt.Errorf("settings: save oauth token: %w", err)
	}

	return nil
}

// SaveOAuthAccount stores the token pair of a new link together with the
// immutable id of the account that granted it and the address of its picture,
// replacing any earlier link. The sign-in opt-in follows keepSignIn's rule.
func (s *Store) SaveOAuthAccount(ctx context.Context, forge, instance string, accountID int64, avatarURL string, token *oauth2.Token) error {
	next := sealedToken{Instance: instance, AccountID: accountID, AvatarURL: avatarURL, Token: token}

	return s.inWriteTx(ctx, "save oauth account", func(tx *sql.Tx) error {
		if err := s.keepSignIn(ctx, tx, forge, &next); err != nil {
			return err
		}

		return s.writeOAuthBlob(ctx, tx, forge, next)
	})
}

func sameInstance(a, b string) bool {
	return strings.TrimSuffix(a, "/") == strings.TrimSuffix(b, "/")
}

func (s *Store) writeOAuthBlob(ctx context.Context, q queryer, forge string, blob sealedToken) error {
	// The pair is sealed by the cipher below before it reaches the database.
	raw, err := json.Marshal(blob)
	if err != nil {
		return fmt.Errorf("settings: encode oauth token: %w", err)
	}

	sealed, err := s.cipher.EncryptBound(string(raw), oauthAAD(forge))
	if err != nil {
		return err
	}

	_, err = q.ExecContext(ctx, `
		INSERT INTO oauth_tokens (forge, token, updated_at, needs_sign_in) VALUES (?, ?, CURRENT_TIMESTAMP, 0)
		ON CONFLICT (forge) DO UPDATE SET token = excluded.token, updated_at = excluded.updated_at, needs_sign_in = 0,
			sign_in_revoked = CASE WHEN ? THEN 0 ELSE sign_in_revoked END`,
		forge, sealed, blob.SignIn,
	)
	if err != nil {
		return fmt.Errorf("settings: save oauth token: %w", err)
	}

	return nil
}

// readOAuthBlob opens forge's sealed row: ErrNotFound when never linked.
func (s *Store) readOAuthBlob(ctx context.Context, q queryer, forge string) (sealedToken, error) {
	var sealed string
	var revoked bool

	err := q.QueryRowContext(ctx, `SELECT token, sign_in_revoked FROM oauth_tokens WHERE forge = ?`, forge).Scan(&sealed, &revoked)
	if errors.Is(err, sql.ErrNoRows) {
		return sealedToken{}, ErrNotFound
	}

	if err != nil {
		return sealedToken{}, fmt.Errorf("settings: read oauth token: %w", err)
	}

	raw, err := s.cipher.DecryptBound(sealed, oauthAAD(forge))
	if err != nil {
		return sealedToken{}, fmt.Errorf("%w: %w", errBadOAuthBlob, err)
	}

	var blob sealedToken
	if err := json.Unmarshal([]byte(raw), &blob); err != nil || blob.Token == nil {
		return sealedToken{}, fmt.Errorf("settings: decode oauth token: %w", errBadOAuthBlob)
	}
	if revoked {
		blob.SignIn = false
	}

	return blob, nil
}

// OAuthToken returns the decrypted token pair for forge and the instance that
// granted it, or ErrNotFound when the forge was never linked.
func (s *Store) OAuthToken(ctx context.Context, forge string) (string, *oauth2.Token, error) {
	blob, err := s.readOAuthBlob(ctx, s.db, forge)
	if err != nil {
		return "", nil, err
	}

	return blob.Instance, blob.Token, nil
}

// LinkedAccount returns the instance forge is linked to and the immutable id
// of the linked account, or ErrNotFound when the forge was never linked. The id
// is 0 for a link made before it was recorded.
func (s *Store) LinkedAccount(ctx context.Context, forge string) (instance string, id int64, err error) {
	blob, err := s.readOAuthBlob(ctx, s.db, forge)
	if err != nil {
		return "", 0, err
	}

	return blob.Instance, blob.AccountID, nil
}

// LinkedAvatar returns the address of the linked account's picture, "" while
// none is recorded, or ErrNotFound when the forge was never linked.
func (s *Store) LinkedAvatar(ctx context.Context, forge string) (string, error) {
	blob, err := s.readOAuthBlob(ctx, s.db, forge)
	if err != nil {
		return "", err
	}

	return blob.AvatarURL, nil
}

// RecordOAuthAccount adds the account id and the picture's address to a link
// that lacks them, keeping its token pair. It does nothing when forge is not
// linked, is linked to another instance or to another account, so a link that
// was replaced in the meantime is never touched.
func (s *Store) RecordOAuthAccount(ctx context.Context, forge, instance string, id int64, avatarURL string) error {
	tx, err := s.db.BeginTx(ctx, nil)
	if err != nil {
		return fmt.Errorf("settings: record oauth account: %w", err)
	}
	defer func() { _ = tx.Rollback() }()

	blob, err := s.readOAuthBlob(ctx, tx, forge)
	if errors.Is(err, ErrNotFound) {
		return nil
	}

	if err != nil {
		return err
	}

	if !sameInstance(blob.Instance, instance) || (blob.AccountID != 0 && blob.AccountID != id) {
		return nil
	}

	if blob.AccountID == id && (blob.AvatarURL != "" || avatarURL == "") {
		return nil
	}

	blob.AccountID = id
	if blob.AvatarURL == "" {
		blob.AvatarURL = avatarURL
	}

	if err := s.rewriteOAuthBlob(ctx, tx, forge, blob); err != nil {
		return err
	}

	if err := tx.Commit(); err != nil {
		return fmt.Errorf("settings: record oauth account: %w", err)
	}

	return nil
}

// rewriteOAuthBlob seals blob back into forge's existing row. updated_at and
// needs_sign_in stay: changing what is recorded about a link is not a new
// sign-in to the forge.
func (s *Store) rewriteOAuthBlob(ctx context.Context, q queryer, forge string, blob sealedToken) error {
	raw, err := json.Marshal(blob)
	if err != nil {
		return fmt.Errorf("settings: encode oauth token: %w", err)
	}

	sealed, err := s.cipher.EncryptBound(string(raw), oauthAAD(forge))
	if err != nil {
		return err
	}

	if _, err := q.ExecContext(ctx,
		`UPDATE oauth_tokens SET token = ?, sign_in_revoked = CASE WHEN ? THEN 0 ELSE sign_in_revoked END WHERE forge = ?`,
		sealed, blob.SignIn, forge); err != nil {
		return fmt.Errorf("settings: rewrite oauth token: %w", err)
	}

	return nil
}

// sealedToken is what the encrypted column holds.
type sealedToken struct {
	Instance string `json:"instance"`
	// AccountID is the forge's immutable id for the linked account, 0 for a
	// link sealed before it was recorded.
	AccountID int64 `json:"accountId,omitempty"`
	// AvatarURL is where the linked account's picture is, "" until read.
	AvatarURL string `json:"avatarUrl,omitempty"`
	// SignIn is the owner's opt-in to sign in to the dashboard with this
	// account. It sits in the sealed blob so a database edit can't switch it
	// on, and a new link starts without it.
	SignIn bool          `json:"signIn,omitempty"`
	Token  *oauth2.Token `json:"token"`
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
