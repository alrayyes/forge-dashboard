package auth

import (
	"context"
	"crypto/rand"
	"database/sql"
	"encoding/base64"
	"errors"
	"fmt"
	"net/http"
	"time"
)

// A board with no owner is set up through a forge by one browser at a time. The
// browser that starts holds setup for SetupHoldTTL, and setup_hold has its one
// row: what it entered lives there, so it goes when the hold does. No row
// counts once the board has an owner.

// ErrSetupHeld is returned when another browser holds setup.
var ErrSetupHeld = errors.New("auth: setup is open in another browser")

// ErrSetupNotHeld is returned when the caller's hold has ended.
var ErrSetupNotHeld = errors.New("auth: this browser no longer holds setup")

// SetupHoldTTL is how long a hold lasts from when it starts.
const SetupHoldTTL = time.Hour

// HoldCookieName carries the hold's secret.
const HoldCookieName = "forge_dashboard_setup_hold"

// HoldSecret is the secret the request's hold cookie carries, "" for none.
func HoldSecret(r *http.Request) string {
	c, err := r.Cookie(HoldCookieName)
	if err != nil {
		return ""
	}

	return c.Value
}

// SetHoldCookie keeps secret in the browser for as long as a hold lasts.
func SetHoldCookie(w http.ResponseWriter, secret string, secure bool) {
	http.SetCookie(w, holdCookie(secret, int(SetupHoldTTL.Seconds()), secure))
}

// ClearHoldCookie drops the hold cookie.
func ClearHoldCookie(w http.ResponseWriter, secure bool) {
	http.SetCookie(w, holdCookie("", -1, secure))
}

// holdCookie is Lax, not Strict: the forge sends the browser back to us.
func holdCookie(value string, maxAge int, secure bool) *http.Cookie {
	return &http.Cookie{ //nolint:gosec // Secure follows the request, as the session cookie's does
		Name: HoldCookieName, Value: value, Path: "/", MaxAge: maxAge,
		HttpOnly: true, Secure: secure, SameSite: http.SameSiteLaxMode,
	}
}

// SetupHold is one browser's claim to finish setup.
type SetupHold struct {
	Forge     string
	ExpiresAt time.Time
	// InstanceURL and ClientID are what the browser last started a sign-in with.
	InstanceURL, ClientID string

	secretHash, attemptHash string
}

// IsAttempt reports whether state belongs to the sign-in this hold last started.
func (h SetupHold) IsAttempt(state string) bool {
	return h.attemptHash != "" && sameHash(hashSecret(state), h.attemptHash)
}

func (h SetupHold) heldBy(secret string) bool {
	return secret != "" && sameHash(hashSecret(secret), h.secretHash)
}

const activeHold = `SELECT secret_hash, forge, expires_at, attempt_hash, instance_url, client_id FROM setup_hold
	WHERE NOT EXISTS (SELECT 1 FROM users WHERE claimed = 1 OR credentials_json != '[]')`

// readHold returns the hold in force at now, or false when there is none.
func readHold(ctx context.Context, q rowQueryer, now time.Time) (SetupHold, bool, error) {
	var h SetupHold
	err := q.QueryRowContext(ctx, activeHold).Scan(&h.secretHash, &h.Forge, &h.ExpiresAt, &h.attemptHash, &h.InstanceURL, &h.ClientID)
	switch {
	case errors.Is(err, sql.ErrNoRows):
		return SetupHold{}, false, nil
	case err != nil:
		return SetupHold{}, false, fmt.Errorf("auth: read the setup hold: %w", err)
	case !now.Before(h.ExpiresAt):
		return h, false, nil
	default:
		return h, true, nil
	}
}

// ActiveSetupHold returns the hold in force, if any, and deletes one that has
// lapsed with everything entered during it.
func (s *Store) ActiveSetupHold(ctx context.Context, now time.Time) (SetupHold, bool, error) {
	h, active, err := readHold(ctx, s.db, now)
	if err != nil || active {
		return h, active, err
	}
	if h.secretHash != "" {
		if _, err := s.db.ExecContext(ctx, `DELETE FROM setup_hold WHERE secret_hash = ?`, h.secretHash); err != nil {
			return SetupHold{}, false, fmt.Errorf("auth: drop the lapsed setup hold: %w", err)
		}
	}

	return SetupHold{}, false, nil
}

// HoldsSetup returns the hold secret belongs to, or false.
func (s *Store) HoldsSetup(ctx context.Context, secret string, now time.Time) (SetupHold, bool, error) {
	if secret == "" {
		return SetupHold{}, false, nil
	}
	h, active, err := s.ActiveSetupHold(ctx, now)
	if err != nil || !active || !h.heldBy(secret) {
		return SetupHold{}, false, err
	}

	return h, true, nil
}

// lockedTx runs do in a transaction that holds the write lock from the start,
// so what do reads is still true when it writes.
func (s *Store) lockedTx(ctx context.Context, do func(*sql.Tx) error) error {
	s.registrationMu.Lock()
	defer s.registrationMu.Unlock()

	return s.inTx(ctx, func(tx *sql.Tx) error {
		if _, err := tx.ExecContext(ctx, `UPDATE users SET id = id WHERE 0`); err != nil {
			return fmt.Errorf("auth: lock for setup: %w", err)
		}

		return do(tx)
	})
}

// StartSetupHold holds setup for forge and returns the secret the browser keeps.
// A browser already holding it gets its own hold back, no longer than before.
// ErrSetupHeld comes with the other browser's hold.
func (s *Store) StartSetupHold(ctx context.Context, current, setupPass, forge string, now time.Time) (secret string, hold SetupHold, err error) {
	raw := make([]byte, 32)
	if _, err := rand.Read(raw); err != nil {
		return "", SetupHold{}, fmt.Errorf("auth: generate the hold secret: %w", err)
	}
	fresh := base64.RawURLEncoding.EncodeToString(raw)

	err = s.lockedTx(ctx, func(tx *sql.Tx) error {
		owned, err := queryHasUser(ctx, tx, `SELECT 1 FROM users WHERE claimed = 1 OR credentials_json != '[]' LIMIT 1`)
		if err != nil {
			return err
		}
		if owned {
			return ErrRegistrationClosed
		}
		h, active, err := readHold(ctx, tx, now)
		switch {
		case err != nil:
			return err
		case active && h.heldBy(current):
			secret, hold = current, h

			return nil
		case active:
			hold = h

			return ErrSetupHeld
		}
		if err := requireSetupPass(ctx, tx, setupPass, now); err != nil {
			return err
		}
		secret, hold = fresh, SetupHold{Forge: forge, ExpiresAt: now.Add(SetupHoldTTL).UTC()}
		if _, err := tx.ExecContext(ctx,
			`INSERT OR REPLACE INTO setup_hold (id, secret_hash, forge, expires_at) VALUES (1, ?, ?, ?)`,
			hashSecret(fresh), forge, hold.ExpiresAt,
		); err != nil {
			return fmt.Errorf("auth: hold setup: %w", err)
		}

		return nil
	})

	return secret, hold, err
}

// RememberSetupAttempt records the sign-in the hold just started, and what was
// typed for it.
func (s *Store) RememberSetupAttempt(ctx context.Context, secret, state, instanceURL, clientID string) error {
	res, err := s.db.ExecContext(ctx,
		`UPDATE setup_hold SET attempt_hash = ?, instance_url = ?, client_id = ? WHERE secret_hash = ?`,
		hashSecret(state), instanceURL, clientID, hashSecret(secret),
	)
	if err != nil {
		return fmt.Errorf("auth: record the setup attempt: %w", err)
	}
	if n, err := res.RowsAffected(); err != nil || n == 0 {
		return ErrSetupNotHeld
	}

	return nil
}

// ReleaseSetupHold ends the caller's hold. Another browser's stays.
func (s *Store) ReleaseSetupHold(ctx context.Context, secret string) error {
	if _, err := s.db.ExecContext(ctx, `DELETE FROM setup_hold WHERE secret_hash = ?`, hashSecret(secret)); err != nil {
		return fmt.Errorf("auth: release the setup hold: %w", err)
	}

	return nil
}

// ClearSetupHold ends any hold. A server does this as it starts.
func (s *Store) ClearSetupHold(ctx context.Context) error {
	if _, err := s.db.ExecContext(ctx, `DELETE FROM setup_hold`); err != nil {
		return fmt.Errorf("auth: clear the setup hold: %w", err)
	}

	return nil
}

// requireNoHold refuses a claim of the board by another way while it is held.
func requireNoHold(ctx context.Context, q rowQueryer, now time.Time) error {
	_, active, err := readHold(ctx, q, now)
	if err != nil {
		return err
	}
	if active {
		return ErrSetupHeld
	}

	return nil
}

// ClaimByForge makes the holder's forge sign-in the board's owner and returns
// the owner's id. The hold and any setup code stay until FinishForgeClaim, so
// UndoForgeClaim leaves the board as it was.
func (s *Store) ClaimByForge(ctx context.Context, secret, username, displayName string, now time.Time) (userID string, err error) {
	raw := make([]byte, 32)
	if _, err := rand.Read(raw); err != nil {
		return "", fmt.Errorf("auth: generate user id: %w", err)
	}

	err = s.lockedTx(ctx, func(tx *sql.Tx) error {
		h, active, err := readHold(ctx, tx, now)
		if err != nil {
			return err
		}
		if !active || !h.heldBy(secret) {
			return ErrSetupNotHeld
		}
		err = tx.QueryRowContext(ctx, `SELECT id FROM users `+OwnerOrder).Scan(&userID)
		if errors.Is(err, sql.ErrNoRows) {
			userID = encodeID(raw)
			_, err = tx.ExecContext(ctx,
				`INSERT INTO users (id, username, display_name, credentials_json, created_at, claimed) VALUES (?, ?, ?, '[]', ?, 1)`,
				userID, username, displayName, now.UTC())
		} else if err == nil {
			_, err = tx.ExecContext(ctx, `UPDATE users SET claimed = 1 WHERE id = ?`, userID)
		}
		if err != nil {
			return fmt.Errorf("auth: claim the board: %w", err)
		}

		return nil
	})

	return userID, err
}

// FinishForgeClaim retires the hold and the setup code of a claimed board.
func (s *Store) FinishForgeClaim(ctx context.Context) error {
	return s.inTx(ctx, func(tx *sql.Tx) error {
		if _, err := tx.ExecContext(ctx, `DELETE FROM setup_hold`); err != nil {
			return fmt.Errorf("auth: retire the setup hold: %w", err)
		}
		if _, err := tx.ExecContext(ctx, `DELETE FROM setup_codes`); err != nil {
			return fmt.Errorf("auth: retire the setup code: %w", err)
		}

		return nil
	})
}

// UndoForgeClaim gives up a claim whose sign-in could not be saved.
func (s *Store) UndoForgeClaim(ctx context.Context, userID string) error {
	if _, err := s.db.ExecContext(ctx, `UPDATE users SET claimed = 0 WHERE id = ? AND credentials_json = '[]'`, userID); err != nil {
		return fmt.Errorf("auth: undo the claim: %w", err)
	}

	return nil
}
