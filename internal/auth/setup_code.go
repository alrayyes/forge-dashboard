package auth

import (
	"context"
	"crypto/rand"
	"crypto/sha256"
	"crypto/subtle"
	"database/sql"
	"encoding/base64"
	"encoding/hex"
	"errors"
	"fmt"
	"strings"
	"time"
)

// A reset board is one reset-passkeys has cleared and nobody has claimed since.
// Setting it up takes the code the command printed, so the first visitor to
// reach it can't take it over. setup_codes holds one row while it waits.

// ErrSetupCodeRefused is what a code that doesn't work answers, wrong, used and
// never issued alike.
var ErrSetupCodeRefused = errors.New("auth: that setup code doesn't work")

// ErrSetupCodeRequired is returned when a passkey would claim a reset board
// without the browser that entered its setup code.
var ErrSetupCodeRequired = errors.New("auth: the setup code is required")

// SetupPassTTL is how long the browser that entered the code may finish setup.
const SetupPassTTL = 15 * time.Minute

// setupCodeAlphabet has 32 characters, without the look-alikes I, L, O and U.
const setupCodeAlphabet = "0123456789ABCDEFGHJKMNPQRSTVWXYZ"

// setupCodeLength characters of five bits each make 80 bits.
const setupCodeLength = 16

// setupWaiting is a row for every reset board still to be claimed. A row left
// behind on an owned board asks for nothing.
const setupWaiting = `SELECT code_hash, browser_hash, browser_expires_at FROM setup_codes
	WHERE NOT EXISTS (SELECT 1 FROM users WHERE claimed = 1 OR credentials_json != '[]')`

type setupRow struct {
	codeHash, browserHash string
	expires               sql.NullTime
}

// waitingSetup returns the reset board's row, or false when no code is asked.
func waitingSetup(ctx context.Context, q rowQueryer) (setupRow, bool, error) {
	var row setupRow
	err := q.QueryRowContext(ctx, setupWaiting).Scan(&row.codeHash, &row.browserHash, &row.expires)
	switch {
	case errors.Is(err, sql.ErrNoRows):
		return setupRow{}, false, nil
	case err != nil:
		return setupRow{}, false, fmt.Errorf("auth: read the setup code: %w", err)
	default:
		return row, true, nil
	}
}

func (r setupRow) passes(pass string, now time.Time) bool {
	return r.expires.Valid && now.Before(r.expires.Time) && sameHash(hashSecret(pass), r.browserHash)
}

// AwaitingSetup reports whether the board was reset and waits for its new
// owner, who needs the setup code.
func (s *Store) AwaitingSetup(ctx context.Context) (bool, error) {
	_, waiting, err := waitingSetup(ctx, s.db)

	return waiting, err
}

// NewSetupCode replaces the code of a reset board, and forgets any browser
// that entered the old one.
func (s *Store) NewSetupCode(ctx context.Context) (code string, err error) {
	err = s.inTx(ctx, func(tx *sql.Tx) error {
		code, err = issueSetupCode(ctx, tx)

		return err
	})

	return code, err
}

func issueSetupCode(ctx context.Context, tx *sql.Tx) (string, error) {
	random := make([]byte, setupCodeLength)
	if _, err := rand.Read(random); err != nil {
		return "", fmt.Errorf("auth: generate the setup code: %w", err)
	}
	var code strings.Builder
	for i, b := range random {
		if i > 0 && i%4 == 0 {
			code.WriteByte('-')
		}
		// 256 is a multiple of 32, so every character is equally likely.
		code.WriteByte(setupCodeAlphabet[int(b)%len(setupCodeAlphabet)])
	}

	_, err := tx.ExecContext(ctx,
		`INSERT OR REPLACE INTO setup_codes (id, code_hash, browser_hash, browser_expires_at) VALUES (1, ?, '', NULL)`,
		hashSecret(normalizeSetupCode(code.String())),
	)
	if err != nil {
		return "", fmt.Errorf("auth: store the setup code: %w", err)
	}

	return code.String(), nil
}

// AcceptSetupCode uses the code up and returns the pass that lets the browser
// which typed it finish setup until now plus SetupPassTTL.
func (s *Store) AcceptSetupCode(ctx context.Context, code string, now time.Time) (string, error) {
	raw := make([]byte, 32)
	if _, err := rand.Read(raw); err != nil {
		return "", fmt.Errorf("auth: generate the setup pass: %w", err)
	}
	pass := base64.RawURLEncoding.EncodeToString(raw)

	err := s.inTx(ctx, func(tx *sql.Tx) error {
		row, waiting, err := waitingSetup(ctx, tx)
		if err != nil {
			return err
		}
		// A used code leaves an empty hash, which matches nothing.
		if !waiting || !sameHash(hashSecret(normalizeSetupCode(code)), row.codeHash) {
			return ErrSetupCodeRefused
		}
		if _, err := tx.ExecContext(ctx,
			`UPDATE setup_codes SET code_hash = '', browser_hash = ?, browser_expires_at = ?`,
			hashSecret(pass), now.Add(SetupPassTTL).UTC(),
		); err != nil {
			return fmt.Errorf("auth: use the setup code: %w", err)
		}

		return nil
	})
	if err != nil {
		return "", err
	}

	return pass, nil
}

// HasSetupPass reports whether pass belongs to the browser that entered the
// reset board's code and still has time to finish.
func (s *Store) HasSetupPass(ctx context.Context, pass string, now time.Time) (bool, error) {
	row, waiting, err := waitingSetup(ctx, s.db)

	return waiting && row.passes(pass, now), err
}

// requireSetupPass refuses a claim of a reset board without its pass.
func requireSetupPass(ctx context.Context, q rowQueryer, pass string, now time.Time) error {
	row, waiting, err := waitingSetup(ctx, q)
	if err != nil {
		return err
	}
	if waiting && !row.passes(pass, now) {
		return ErrSetupCodeRequired
	}

	return nil
}

// normalizeSetupCode forgives how a code is typed: case, separators and the
// letters mistaken for digits.
func normalizeSetupCode(code string) string {
	return strings.NewReplacer("-", "", " ", "", "O", "0", "I", "1", "L", "1").Replace(strings.ToUpper(code))
}

// hashSecret is what is stored of a random secret. Both kinds here carry too
// much entropy to guess from the hash.
func hashSecret(secret string) string {
	sum := sha256.Sum256([]byte(secret))

	return hex.EncodeToString(sum[:])
}

func sameHash(a, b string) bool {
	return subtle.ConstantTimeCompare([]byte(a), []byte(b)) == 1
}
