package settings

import (
	"context"
	"database/sql"
	"errors"
	"fmt"
	"time"
)

// forgeNoticesToldSchema is the mentions and assignments already told, so that
// a restart doesn't tell them again, and when each account's unread ones were
// last checked.
const forgeNoticesToldSchema = `
	CREATE TABLE IF NOT EXISTS forge_notices_told (
		notice TEXT PRIMARY KEY
	);
	CREATE TABLE IF NOT EXISTS forge_notices_watched (
		account TEXT PRIMARY KEY,
		checked_at INTEGER NOT NULL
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

// ForgeNoticesCheckedAt is when account's unread notices were last checked,
// false when not since the watch last stopped.
func (s *Store) ForgeNoticesCheckedAt(ctx context.Context, account string) (time.Time, bool, error) {
	var unix int64
	err := s.db.QueryRowContext(ctx, `SELECT checked_at FROM forge_notices_watched WHERE account = ?`, account).Scan(&unix)
	if errors.Is(err, sql.ErrNoRows) {
		return time.Time{}, false, nil
	}
	if err != nil {
		return time.Time{}, false, fmt.Errorf("settings: read checked forge notices: %w", err)
	}

	return time.Unix(unix, 0), true, nil
}

// SetForgeNoticesCheckedAt records when account's unread notices were checked.
func (s *Store) SetForgeNoticesCheckedAt(ctx context.Context, account string, at time.Time) error {
	if _, err := s.db.ExecContext(ctx, `
		INSERT INTO forge_notices_watched (account, checked_at) VALUES (?, ?)
		ON CONFLICT (account) DO UPDATE SET checked_at = excluded.checked_at`, account, at.Unix()); err != nil {
		return fmt.Errorf("settings: save checked forge notices: %w", err)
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
