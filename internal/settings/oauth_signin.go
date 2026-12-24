package settings

import (
	"context"
	"errors"
	"fmt"
)

// ErrAccountNotRecorded is what SetSignIn answers for a link made before the
// account's id was recorded. Sign-in matches on that id, so the link can't be
// used until it is backfilled.
var ErrAccountNotRecorded = errors.New("settings: the linked account's id is not recorded")

// SignInEnabled reports whether the owner opted in to signing in with forge's
// linked account. A forge that was never linked is off.
func (s *Store) SignInEnabled(ctx context.Context, forge string) (bool, error) {
	blob, err := s.readOAuthBlob(ctx, s.db, forge)
	if errors.Is(err, ErrNotFound) {
		return false, nil
	}

	if err != nil {
		return false, err
	}

	return blob.SignIn, nil
}

// SetSignIn turns the sign-in opt-in for forge on or off, keeping the token
// pair and account id. It answers ErrNotFound for a forge that isn't linked
// and ErrAccountNotRecorded when turning it on for a link with no account id.
// Turning off the only way in is ErrLastWayIn.
func (s *Store) SetSignIn(ctx context.Context, forge string, enabled bool) error {
	tx, err := s.db.BeginTx(ctx, nil)
	if err != nil {
		return fmt.Errorf("settings: set sign-in: %w", err)
	}
	defer func() { _ = tx.Rollback() }()

	blob, err := s.readOAuthBlob(ctx, tx, forge)
	if err != nil {
		return err
	}

	if enabled && blob.AccountID == 0 {
		return ErrAccountNotRecorded
	}

	if !enabled {
		if err := s.keepsAWayIn(ctx, tx, forge); err != nil {
			return err
		}
	}
	blob.SignIn = enabled

	if err := s.rewriteOAuthBlob(ctx, tx, forge, blob); err != nil {
		return err
	}

	if err := tx.Commit(); err != nil {
		return fmt.Errorf("settings: set sign-in: %w", err)
	}

	return nil
}
