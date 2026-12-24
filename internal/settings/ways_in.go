package settings

import (
	"context"
	"database/sql"
	"errors"
	"fmt"
)

// The ways to sign in are each passkey and each linked forge account that is
// allowed to. No change may leave none, so every write that ends a forge
// sign-in asks here, in its own transaction.
var (
	// ErrLastWayIn: the change would leave no way to sign in.
	ErrLastWayIn = errors.New("settings: this is the only way to sign in")
	// ErrWaysUnreadable: the ways to sign in couldn't be read. Worth retrying.
	ErrWaysUnreadable = errors.New("settings: couldn't read the ways to sign in")
	// ErrPasskeyRequired: a passkey is registered, and the request's session
	// didn't begin with one.
	ErrPasskeyRequired = errors.New("settings: sign in with a passkey to do this")
)

const githubForge = "github"

var signInForgeNames = []string{githubForge, forgejoForge}

// SetPasskeys wires up how to tell whether a passkey is registered. It is read
// inside the change's own transaction, so it must read through the one it is
// given. Without it no passkey counts. Call it before serving.
func (s *Store) SetPasskeys(registered func(context.Context, *sql.Tx) (bool, error)) {
	s.passkeys = registered
}

func (s *Store) hasPasskey(ctx context.Context, tx *sql.Tx) (bool, error) {
	if s.passkeys == nil {
		return false, nil
	}
	registered, err := s.passkeys(ctx, tx)
	if err != nil {
		return false, fmt.Errorf("%w: %w", ErrWaysUnreadable, err)
	}

	return registered, nil
}

// signInAllowed reports whether forge's linked account may sign in: the owner
// opted in and the account's id, which sign-in matches on, is recorded.
func (s *Store) signInAllowed(ctx context.Context, tx *sql.Tx, forge string) (bool, error) {
	blob, err := s.readOAuthBlob(ctx, tx, forge)
	if errors.Is(err, ErrNotFound) {
		return false, nil
	}
	if err != nil {
		return false, fmt.Errorf("%w: %w", ErrWaysUnreadable, err)
	}

	return blob.SignIn && blob.AccountID != 0, nil
}

// ForgeSignInAllowed reports whether any forge account may sign in. One that
// can't be read doesn't hide another that may.
func (s *Store) ForgeSignInAllowed(ctx context.Context, tx *sql.Tx) (bool, error) {
	var unreadable error
	for _, forge := range signInForgeNames {
		allowed, err := s.signInAllowed(ctx, tx, forge)
		if allowed {
			return true, nil
		}
		unreadable = errors.Join(unreadable, err)
	}

	return false, unreadable
}

// keepsAWayIn refuses a change that ends forge's sign-in while nothing else
// would let the owner in. With a passkey registered nothing more is read.
func (s *Store) keepsAWayIn(ctx context.Context, tx *sql.Tx, forge string) error {
	registered, err := s.hasPasskey(ctx, tx)
	if err != nil || registered {
		return err
	}
	ends, err := s.signInAllowed(ctx, tx, forge)
	if err != nil || !ends {
		return err
	}
	for _, other := range signInForgeNames {
		if other == forge {
			continue
		}
		allowed, err := s.signInAllowed(ctx, tx, other)
		if err != nil || allowed {
			return err
		}
	}

	return ErrLastWayIn
}

// CheckDisconnect says whether forge's sign-in could end now, for a step that
// can't be taken back and runs before the write: revoking a grant, or sending
// the owner off to create an App. The write checks again. forgeSession is
// refused as by DisconnectForgeWithoutPasskey.
func (s *Store) CheckDisconnect(ctx context.Context, forge string, forgeSession bool) error {
	tx, err := s.db.BeginTx(ctx, nil)
	if err != nil {
		return fmt.Errorf("%w: %w", ErrWaysUnreadable, err)
	}
	defer func() { _ = tx.Rollback() }()

	return s.mayDisconnect(ctx, tx, forge, forgeSession)
}

func (s *Store) mayDisconnect(ctx context.Context, tx *sql.Tx, forge string, forgeSession bool) error {
	if forgeSession {
		registered, err := s.hasPasskey(ctx, tx)
		if err != nil {
			return err
		}
		if registered {
			return ErrPasskeyRequired
		}
	}

	return s.keepsAWayIn(ctx, tx, forge)
}

// keepSignIn carries the opt-in of the link being replaced over to next when
// it is the same account on the same instance. Another account starts with it
// off, and is refused when the old one was the only way in. A row that can't
// be opened signs nobody in, so it is simply replaced.
func (s *Store) keepSignIn(ctx context.Context, tx *sql.Tx, forge string, next *sealedToken) error {
	old, err := s.readOAuthBlob(ctx, tx, forge)
	switch {
	case errors.Is(err, ErrNotFound), errors.Is(err, errBadOAuthBlob):
		return nil
	case err != nil:
		return fmt.Errorf("%w: %w", ErrWaysUnreadable, err)
	}
	if old.AccountID != 0 && old.AccountID == next.AccountID && sameInstance(old.Instance, next.Instance) {
		next.SignIn = old.SignIn

		return nil
	}

	return s.keepsAWayIn(ctx, tx, forge)
}
