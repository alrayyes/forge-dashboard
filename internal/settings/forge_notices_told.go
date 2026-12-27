package settings

import (
	"context"
	"database/sql"
	"errors"
	"fmt"
)

// forgeNoticesToldSchema is the mentions and assignments already told, so that
// a restart doesn't tell them again, and the accounts whose unread ones were
// taken as told when the watch first read them.
const forgeNoticesToldSchema = `
	CREATE TABLE IF NOT EXISTS forge_notices_told (
		notice TEXT PRIMARY KEY
	);
	CREATE TABLE IF NOT EXISTS forge_notices_watched (
		account TEXT PRIMARY KEY
	);
`

// forgeNoticesKept bounds the table. It is far more than one read lists;
// forgetting the oldest only risks telling it again.
const forgeNoticesKept = 2000

// ClaimForgeNotice marks notice as told, and says whether it was new.
func (s *Store) ClaimForgeNotice(ctx context.Context, notice string) (bool, error) {
	res, err := s.db.ExecContext(ctx, `INSERT OR IGNORE INTO forge_notices_told (notice) VALUES (?)`, notice)
	if err != nil {
		return false, fmt.Errorf("settings: claim forge notice: %w", err)
	}
	added, err := res.RowsAffected()
	if err != nil || added == 0 {
		return false, err //nolint:wrapcheck // nil, or the driver's own
	}
	if _, err := s.db.ExecContext(ctx, `
		DELETE FROM forge_notices_told WHERE rowid <= (
			SELECT rowid FROM forge_notices_told ORDER BY rowid DESC LIMIT 1 OFFSET ?)`, forgeNoticesKept); err != nil {
		return false, fmt.Errorf("settings: prune forge notices: %w", err)
	}

	return true, nil
}

// ForgeNoticesWatched reports whether account's unread notices have been read
// once since the watch last stopped.
func (s *Store) ForgeNoticesWatched(ctx context.Context, account string) (bool, error) {
	var one int
	err := s.db.QueryRowContext(ctx, `SELECT 1 FROM forge_notices_watched WHERE account = ?`, account).Scan(&one)
	if errors.Is(err, sql.ErrNoRows) {
		return false, nil
	}
	if err != nil {
		return false, fmt.Errorf("settings: read watched forge notices: %w", err)
	}

	return true, nil
}

// SetForgeNoticesWatched records that account's unread notices have been read.
func (s *Store) SetForgeNoticesWatched(ctx context.Context, account string) error {
	if _, err := s.db.ExecContext(ctx, `INSERT OR IGNORE INTO forge_notices_watched (account) VALUES (?)`, account); err != nil {
		return fmt.Errorf("settings: save watched forge notices: %w", err)
	}

	return nil
}

// StopWatchingForgeNotices makes the next read a first one again. What was told
// stays told.
func (s *Store) StopWatchingForgeNotices(ctx context.Context) error {
	if _, err := s.db.ExecContext(ctx, `DELETE FROM forge_notices_watched`); err != nil {
		return fmt.Errorf("settings: forget watched forge notices: %w", err)
	}

	return nil
}
