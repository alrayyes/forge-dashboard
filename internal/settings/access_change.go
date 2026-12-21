package settings

import (
	"context"
	"fmt"
	"time"

	"github.com/alrayyes/forge-dashboard/internal/dashboard"
)

// accessChangesSchema is the table RecordAccessChange writes. It holds what a
// repository's access change says and whether the owner dismissed it, and
// nothing a key is made of: a title, a write flag and an account name.
const accessChangesSchema = `
	CREATE TABLE IF NOT EXISTS access_changes (
		id TEXT NOT NULL PRIMARY KEY,
		forge TEXT NOT NULL,
		repo_full_name TEXT NOT NULL,
		kind TEXT NOT NULL,
		subject TEXT NOT NULL,
		can_write BOOLEAN NOT NULL,
		at TIMESTAMP NOT NULL,
		url TEXT NOT NULL,
		dismissed BOOLEAN NOT NULL DEFAULT 0
	);
`

// RecordAccessChange stores c. One already stored under the same ID is left as
// it is, so a delivery the forge sends twice neither doubles the line nor
// brings back one the owner dismissed.
func (s *Store) RecordAccessChange(ctx context.Context, c dashboard.AccessChange) error {
	_, err := s.db.ExecContext(ctx, `
		INSERT INTO access_changes (id, forge, repo_full_name, kind, subject, can_write, at, url)
		VALUES (?, ?, ?, ?, ?, ?, ?, ?)
		ON CONFLICT (id) DO NOTHING`,
		c.ID, string(c.Forge), c.Repo, string(c.Kind), c.Subject, c.CanWrite, c.At.UTC(), c.URL)
	if err != nil {
		return fmt.Errorf("settings: record access change: %w", err)
	}

	return nil
}

// RemoveAccessChange forgets the change with id, dismissed or not: the access
// it reported is gone, so a later return of it is news again. Idempotent.
func (s *Store) RemoveAccessChange(ctx context.Context, id string) error {
	if _, err := s.db.ExecContext(ctx, `DELETE FROM access_changes WHERE id = ?`, id); err != nil {
		return fmt.Errorf("settings: remove access change: %w", err)
	}

	return nil
}

// AccessChanges lists the changes not dismissed, in board order. It is empty,
// never nil, when there are none.
func (s *Store) AccessChanges(ctx context.Context) ([]dashboard.AccessChange, error) {
	rows, err := s.db.QueryContext(ctx, `
		SELECT id, forge, repo_full_name, kind, subject, can_write, at, url
		FROM access_changes WHERE dismissed = 0`)
	if err != nil {
		return nil, fmt.Errorf("settings: list access changes: %w", err)
	}
	defer func() { _ = rows.Close() }()

	out := []dashboard.AccessChange{}
	for rows.Next() {
		var c dashboard.AccessChange
		var forge, kind string
		var at time.Time
		if err := rows.Scan(&c.ID, &forge, &c.Repo, &kind, &c.Subject, &c.CanWrite, &at, &c.URL); err != nil {
			return nil, fmt.Errorf("settings: scan access change: %w", err)
		}
		c.Forge, c.Kind, c.At = dashboard.Forge(forge), dashboard.AccessChangeKind(kind), at
		out = append(out, c)
	}
	if err := rows.Err(); err != nil {
		return nil, fmt.Errorf("settings: list access changes: %w", err)
	}
	dashboard.SortAccessChanges(out)

	return out, nil
}

// DismissAccessChange hides the change with id from the list until it is
// restored. ErrNotFound when no change has that id.
func (s *Store) DismissAccessChange(ctx context.Context, id string) error {
	return s.setAccessDismissed(ctx, id, true)
}

// RestoreAccessChange undoes DismissAccessChange. ErrNotFound when no change
// has that id.
func (s *Store) RestoreAccessChange(ctx context.Context, id string) error {
	return s.setAccessDismissed(ctx, id, false)
}

func (s *Store) setAccessDismissed(ctx context.Context, id string, dismissed bool) error {
	res, err := s.db.ExecContext(ctx, `UPDATE access_changes SET dismissed = ? WHERE id = ?`, dismissed, id)
	if err != nil {
		return fmt.Errorf("settings: dismiss access change: %w", err)
	}
	if n, _ := res.RowsAffected(); n == 0 {
		return ErrNotFound
	}

	return nil
}
