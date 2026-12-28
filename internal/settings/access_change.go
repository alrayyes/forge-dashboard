package settings

import (
	"context"
	"database/sql"
	"fmt"
	"strings"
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

// OnAccessChange has observe told of each change RecordAccessChange stores for
// the first time, unless the repository's baseline is quiet. It is called on the recording goroutine, so it must not
// block. Call before anything records.
func (s *Store) OnAccessChange(observe func(dashboard.AccessChange)) {
	s.accessObserver = observe
}

// RecordAccessChange stores c. One already stored under the same ID is left as
// it is, so a delivery the forge sends twice neither doubles the line nor
// brings back one the owner dismissed.
func (s *Store) RecordAccessChange(ctx context.Context, c dashboard.AccessChange) error {
	res, err := s.db.ExecContext(ctx, `
		INSERT INTO access_changes (id, forge, repo_full_name, kind, subject, can_write, at, url)
		VALUES (?, ?, ?, ?, ?, ?, ?, ?)
		ON CONFLICT (id) DO NOTHING`,
		c.ID, string(c.Forge), c.Repo, string(c.Kind), c.Subject, c.CanWrite, c.At.UTC(), c.URL)
	if err != nil {
		return fmt.Errorf("settings: record access change: %w", err)
	}
	if n, err := res.RowsAffected(); err != nil || n != 1 || s.accessObserver == nil {
		return nil
	}
	quiet, err := s.accessIsQuiet(ctx, c.Forge, c.Repo)
	if err != nil {
		return err
	}
	if !quiet {
		s.accessObserver(c)
	}

	return nil
}

// RemoveAccessChange forgets the change with id, hidden or not: the access
// it reported is gone, so a later return of it is news again. Idempotent.
func (s *Store) RemoveAccessChange(ctx context.Context, id string) error {
	if _, err := s.db.ExecContext(ctx, `DELETE FROM access_changes WHERE id = ?`, id); err != nil {
		return fmt.Errorf("settings: remove access change: %w", err)
	}
	if _, err := s.db.ExecContext(ctx,
		`DELETE FROM hidden_needs_you WHERE kind = ? AND item_id = ?`, string(HiddenAccessChange), id); err != nil {
		return fmt.Errorf("settings: remove access change hide: %w", err)
	}

	return nil
}

// PruneAccessChanges deletes, dismissed or not, the changes older than cutoff
// and those of a repository the forge no longer lists. tracked is every
// repository the board follows, carried-over ones included. A forge with none
// in it is left alone for the gone check, so a failed read can't empty its
// rows. Names compare without regard to case.
func (s *Store) PruneAccessChanges(ctx context.Context, tracked []dashboard.Repo, cutoff time.Time) (dashboard.AccessChangesPruned, error) {
	var out dashboard.AccessChangesPruned
	tx, err := s.db.BeginTx(ctx, nil)
	if err != nil {
		return out, fmt.Errorf("settings: begin prune access changes: %w", err)
	}
	defer func() { _ = tx.Rollback() }()

	res, err := tx.ExecContext(ctx, `DELETE FROM access_changes WHERE at < ?`, cutoff.UTC())
	if err != nil {
		return out, fmt.Errorf("settings: prune aged access changes: %w", err)
	}
	aged, _ := res.RowsAffected()
	out.Aged = int(aged)

	gone, err := goneAccessChanges(ctx, tx, tracked)
	if err != nil {
		return out, err
	}
	for _, id := range gone {
		if _, err := tx.ExecContext(ctx, `DELETE FROM access_changes WHERE id = ?`, id); err != nil {
			return out, fmt.Errorf("settings: prune gone access changes: %w", err)
		}
	}
	out.Gone = len(gone)
	if _, err := tx.ExecContext(ctx, `
		DELETE FROM hidden_needs_you
		WHERE kind = ? AND item_id NOT IN (SELECT id FROM access_changes)`, string(HiddenAccessChange)); err != nil {
		return out, fmt.Errorf("settings: prune access change hides: %w", err)
	}
	if err := pruneAccessBaselines(ctx, tx, tracked); err != nil {
		return out, err
	}

	if err := tx.Commit(); err != nil {
		return out, fmt.Errorf("settings: commit prune access changes: %w", err)
	}

	return out, nil
}

// goneAccessChanges is the IDs of the stored changes whose forge lists
// repositories in tracked but not the change's own.
func goneAccessChanges(ctx context.Context, tx *sql.Tx, tracked []dashboard.Repo) ([]string, error) {
	have := make(map[string]struct{}, len(tracked))
	forges := make(map[string]struct{})
	for _, r := range tracked {
		have[string(r.Forge)+"\x00"+strings.ToLower(r.FullName)] = struct{}{}
		forges[string(r.Forge)] = struct{}{}
	}
	if len(forges) == 0 {
		return nil, nil
	}

	rows, err := tx.QueryContext(ctx, `SELECT id, forge, repo_full_name FROM access_changes`)
	if err != nil {
		return nil, fmt.Errorf("settings: list access changes to prune: %w", err)
	}
	defer func() { _ = rows.Close() }()

	var gone []string
	for rows.Next() {
		var id, forge, repo string
		if err := rows.Scan(&id, &forge, &repo); err != nil {
			return nil, fmt.Errorf("settings: scan access change to prune: %w", err)
		}
		if _, listed := forges[forge]; !listed {
			continue
		}
		if _, ok := have[forge+"\x00"+strings.ToLower(repo)]; !ok {
			gone = append(gone, id)
		}
	}
	if err := rows.Err(); err != nil {
		return nil, fmt.Errorf("settings: list access changes to prune: %w", err)
	}

	return gone, nil
}

// AccessChanges lists every change in board order, the dismissed ones marked
// Hidden. It is empty, never nil, when there are none.
func (s *Store) AccessChanges(ctx context.Context) ([]dashboard.AccessChange, error) {
	rows, err := s.db.QueryContext(ctx, `
		SELECT id, forge, repo_full_name, kind, subject, can_write, at, url, dismissed
		FROM access_changes`)
	if err != nil {
		return nil, fmt.Errorf("settings: list access changes: %w", err)
	}
	defer func() { _ = rows.Close() }()

	out := []dashboard.AccessChange{}
	for rows.Next() {
		var c dashboard.AccessChange
		var forge, kind string
		var at time.Time
		if err := rows.Scan(&c.ID, &forge, &c.Repo, &kind, &c.Subject, &c.CanWrite, &at, &c.URL, &c.Hidden); err != nil {
			return nil, fmt.Errorf("settings: scan access change: %w", err)
		}
		c.Forge, c.Kind, c.At = dashboard.Forge(forge), dashboard.AccessChangeKind(kind), at
		c.HideID = c.ID
		out = append(out, c)
	}
	if err := rows.Err(); err != nil {
		return nil, fmt.Errorf("settings: list access changes: %w", err)
	}
	dashboard.SortAccessChanges(out)

	return out, nil
}

// DismissAccessChange hides the change with id until it is restored. ErrNotFound when no change has that id.
func (s *Store) DismissAccessChange(ctx context.Context, id string) error {
	return s.setAccessDismissed(ctx, id, true)
}

// RestoreAccessChange shows the change with id again, whether it was dismissed
// or hidden for a while. ErrNotFound when no change has that id.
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
	if _, err := s.db.ExecContext(ctx,
		`DELETE FROM hidden_needs_you WHERE kind = ? AND item_id = ?`, string(HiddenAccessChange), id); err != nil {
		return fmt.Errorf("settings: end access change hide: %w", err)
	}

	return nil
}
