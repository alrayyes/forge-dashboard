package settings

import (
	"context"
	"errors"
	"fmt"
	"time"
)

// Update saves what change returns for the settings saved now, and returns
// them as Get now reads them, which isn't always what change returned. Reading
// them and writing are one transaction, so no other save or disconnect lands in
// between. forgejoLinked says whether a Forgejo account is linked at that same
// moment. change gets the zero Credentials when none were ever saved,
// must not use the Store, and by returning an error leaves everything as it was.
// The installations change only as the InstallationChange it returns asks: the
// ID in the Credentials it returns isn't written.
func (s *Store) Update(
	ctx context.Context, change func(saved Credentials, forgejoLinked bool) (Credentials, InstallationChange, error),
) (Credentials, error) {
	tx, err := s.db.BeginTx(ctx, nil)
	if err != nil {
		return Credentials{}, fmt.Errorf("settings: update credentials: %w", err)
	}
	defer func() { _ = tx.Rollback() }()

	// A write goes first, taking SQLite's write lock before anything is read.
	// It takes the lock even when there is no row for it to match.
	if _, err := tx.ExecContext(ctx, `UPDATE settings SET id = id`); err != nil {
		return Credentials{}, fmt.Errorf("settings: update credentials: %w", err)
	}

	saved, err := s.read(ctx, tx)
	if err != nil && !errors.Is(err, ErrNotFound) {
		return Credentials{}, err
	}
	linked, err := hasOAuthToken(ctx, tx, forgejoForge)
	if err != nil {
		return Credentials{}, err
	}

	next, installations, err := change(saved, linked)
	if err != nil {
		return Credentials{}, err
	}
	if next.GitHubAppInstallationID, err = applyInstallationChange(ctx, tx, installations); err != nil {
		return Credentials{}, err
	}
	if err := s.writeCredentials(ctx, tx, next); err != nil {
		return Credentials{}, err
	}
	written, err := s.read(ctx, tx)
	if err != nil {
		return Credentials{}, err
	}

	if err := tx.Commit(); err != nil {
		return Credentials{}, fmt.Errorf("settings: update credentials: %w", err)
	}

	return written, nil
}

// SetTheme saves the theme and no other setting, making the settings row if
// there is none.
func (s *Store) SetTheme(ctx context.Context, theme string) error {
	_, err := s.db.ExecContext(ctx, `
		INSERT INTO settings (id, theme, updated_at) VALUES (1, ?, ?)
		ON CONFLICT (id) DO UPDATE SET theme = excluded.theme, updated_at = excluded.updated_at`,
		theme, time.Now().UTC())
	if err != nil {
		return fmt.Errorf("settings: save theme: %w", err)
	}

	return nil
}

// SetTimezone is SetTheme for the timezone.
func (s *Store) SetTimezone(ctx context.Context, timezone string) error {
	_, err := s.db.ExecContext(ctx, `
		INSERT INTO settings (id, timezone, updated_at) VALUES (1, ?, ?)
		ON CONFLICT (id) DO UPDATE SET timezone = excluded.timezone, updated_at = excluded.updated_at`,
		timezone, time.Now().UTC())
	if err != nil {
		return fmt.Errorf("settings: save timezone: %w", err)
	}

	return nil
}
