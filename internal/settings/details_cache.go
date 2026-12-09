package settings

import (
	"context"
	"database/sql"
	"errors"
	"fmt"
	"time"
)

// detailsCacheSchema is the table SaveDetails writes: the last dialog read for
// an item, kept as the JSON the API answered so a forge that can't be read
// still has something to show (#5087).
const detailsCacheSchema = `
	CREATE TABLE IF NOT EXISTS details_cache (
		forge TEXT NOT NULL,
		kind TEXT NOT NULL,
		repo_full_name TEXT NOT NULL,
		item TEXT NOT NULL,
		body BLOB NOT NULL,
		read_at TIMESTAMP NOT NULL,
		PRIMARY KEY (forge, kind, repo_full_name, item)
	);
	CREATE INDEX IF NOT EXISTS details_cache_read_at ON details_cache (read_at);
`

// MaxDetails is how many items' last reads are kept; the oldest go first.
const MaxDetails = 500

// DetailsRef names one item's dialog read: Kind is "pull-request", "issue" or
// "release", ID the number or the release tag.
type DetailsRef struct {
	Forge string
	Kind  string
	Repo  string
	ID    string
}

// SaveDetails keeps body as the last read of ref, at readAt, replacing any
// earlier one and dropping the oldest reads beyond MaxDetails.
func (s *Store) SaveDetails(ctx context.Context, ref DetailsRef, body []byte, readAt time.Time) error {
	tx, err := s.db.BeginTx(ctx, nil)
	if err != nil {
		return fmt.Errorf("settings: save details: %w", err)
	}
	defer func() { _ = tx.Rollback() }()

	_, err = tx.ExecContext(ctx, `
		INSERT INTO details_cache (forge, kind, repo_full_name, item, body, read_at)
		VALUES (?, ?, ?, ?, ?, ?)
		ON CONFLICT (forge, kind, repo_full_name, item)
		DO UPDATE SET body = excluded.body, read_at = excluded.read_at`,
		ref.Forge, ref.Kind, ref.Repo, ref.ID, body, readAt.UTC())
	if err != nil {
		return fmt.Errorf("settings: save details: %w", err)
	}
	_, err = tx.ExecContext(ctx, `
		DELETE FROM details_cache WHERE rowid IN (
			SELECT rowid FROM details_cache ORDER BY read_at DESC LIMIT -1 OFFSET ?)`, MaxDetails)
	if err != nil {
		return fmt.Errorf("settings: trim details: %w", err)
	}
	if err := tx.Commit(); err != nil {
		return fmt.Errorf("settings: save details: %w", err)
	}

	return nil
}

// LoadDetails returns the last read of ref and when it was made. ok is false
// when none is kept.
func (s *Store) LoadDetails(ctx context.Context, ref DetailsRef) (body []byte, readAt time.Time, ok bool, err error) {
	err = s.db.QueryRowContext(ctx, `
		SELECT body, read_at FROM details_cache
		WHERE forge = ? AND kind = ? AND repo_full_name = ? AND item = ?`,
		ref.Forge, ref.Kind, ref.Repo, ref.ID).Scan(&body, &readAt)
	if errors.Is(err, sql.ErrNoRows) {
		return nil, time.Time{}, false, nil
	}
	if err != nil {
		return nil, time.Time{}, false, fmt.Errorf("settings: load details: %w", err)
	}

	return body, readAt, true, nil
}
