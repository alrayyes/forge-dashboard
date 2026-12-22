package settings

import (
	"context"
	"fmt"

	"github.com/alrayyes/forge-dashboard/internal/dashboard"
)

// accessSeenSchema is the table SaveAccessBaseline writes: one row per deploy
// key id or collaborator login a repository had at its last read, and one
// visibility row that also marks the repository as read. Ids and logins only.
const accessSeenSchema = `
	CREATE TABLE IF NOT EXISTS access_seen (
		forge TEXT NOT NULL,
		repo_full_name TEXT NOT NULL,
		kind TEXT NOT NULL,
		ref TEXT NOT NULL,
		PRIMARY KEY (forge, repo_full_name, kind, ref)
	);
`

const (
	seenVisibility   = "visibility"
	seenKey          = "deployKey"
	seenCollaborator = "collaborator"
)

// AccessBaseline implements dashboard.AccessBaselineStore. It reports false
// for a repository that was never saved.
func (s *Store) AccessBaseline(ctx context.Context, forge dashboard.Forge, repo string) (dashboard.AccessBaseline, bool, error) {
	var b dashboard.AccessBaseline
	rows, err := s.db.QueryContext(ctx, `SELECT kind, ref FROM access_seen WHERE forge = ? AND repo_full_name = ?`, string(forge), repo)
	if err != nil {
		return b, false, fmt.Errorf("settings: read access baseline: %w", err)
	}
	defer func() { _ = rows.Close() }()

	found := false
	for rows.Next() {
		var kind, ref string
		if err := rows.Scan(&kind, &ref); err != nil {
			return b, false, fmt.Errorf("settings: scan access baseline: %w", err)
		}
		found = true
		switch kind {
		case seenVisibility:
			b.Visibility = dashboard.Visibility(ref)
		case seenKey:
			b.Keys = append(b.Keys, ref)
		case seenCollaborator:
			b.Collaborators = append(b.Collaborators, ref)
		}
	}
	if err := rows.Err(); err != nil {
		return b, false, fmt.Errorf("settings: read access baseline: %w", err)
	}

	return b, found, nil
}

// SaveAccessBaseline implements dashboard.AccessBaselineStore, replacing the
// repository's rows in one transaction.
func (s *Store) SaveAccessBaseline(ctx context.Context, forge dashboard.Forge, repo string, b dashboard.AccessBaseline) error {
	tx, err := s.db.BeginTx(ctx, nil)
	if err != nil {
		return fmt.Errorf("settings: begin save access baseline: %w", err)
	}
	defer func() { _ = tx.Rollback() }()

	if _, err := tx.ExecContext(ctx, `DELETE FROM access_seen WHERE forge = ? AND repo_full_name = ?`, string(forge), repo); err != nil {
		return fmt.Errorf("settings: clear access baseline: %w", err)
	}
	insert := func(kind, ref string) error {
		_, err := tx.ExecContext(ctx, `INSERT INTO access_seen (forge, repo_full_name, kind, ref) VALUES (?, ?, ?, ?) ON CONFLICT DO NOTHING`, string(forge), repo, kind, ref)
		if err != nil {
			return fmt.Errorf("settings: save access baseline: %w", err)
		}

		return nil
	}
	if err := insert(seenVisibility, string(b.Visibility)); err != nil {
		return err
	}
	for _, k := range b.Keys {
		if err := insert(seenKey, k); err != nil {
			return err
		}
	}
	for _, c := range b.Collaborators {
		if err := insert(seenCollaborator, c); err != nil {
			return err
		}
	}
	if err := tx.Commit(); err != nil {
		return fmt.Errorf("settings: commit access baseline: %w", err)
	}

	return nil
}
