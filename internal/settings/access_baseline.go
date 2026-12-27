package settings

import (
	"context"
	"database/sql"
	"encoding/json"
	"errors"
	"fmt"
	"strings"

	"github.com/alrayyes/forge-dashboard/internal/dashboard"
)

// accessBaselinesSchema is the table SaveAccessBaseline writes: what the last
// good read of a repository listed, as key IDs and logins. It holds nothing a
// key is made of, not even a title. A quiet one is old enough that what the
// next read finds is listed but not announced (see MuteAccessBaselines).
const accessBaselinesSchema = `
	CREATE TABLE IF NOT EXISTS access_baselines (
		forge TEXT NOT NULL,
		repo_full_name TEXT NOT NULL,
		visibility TEXT NOT NULL,
		key_ids TEXT NOT NULL,
		collaborators TEXT NOT NULL,
		quiet BOOLEAN NOT NULL DEFAULT 0,
		PRIMARY KEY (forge, repo_full_name)
	);
`

// keepAccessQuiet adds quiet to a table made before the notices. Its rows can
// be any age, so they start quiet.
func (s *Store) keepAccessQuiet(ctx context.Context) error {
	return s.addColumn(ctx, "access_baselines", "quiet", "quiet access baselines",
		`ALTER TABLE access_baselines ADD COLUMN quiet BOOLEAN NOT NULL DEFAULT 0`,
		`UPDATE access_baselines SET quiet = 1`)
}

// MuteAccessBaselines is for when nobody would be told: each repository's next
// good read lists what is new on the board and announces none of it, so that
// turning notices on doesn't send what piled up.
func (s *Store) MuteAccessBaselines(ctx context.Context) error {
	if _, err := s.db.ExecContext(ctx, `UPDATE access_baselines SET quiet = 1 WHERE quiet = 0`); err != nil {
		return fmt.Errorf("settings: mute access baselines: %w", err)
	}

	return nil
}

func (s *Store) accessIsQuiet(ctx context.Context, forge dashboard.Forge, repo string) (bool, error) {
	var quiet bool
	err := s.db.QueryRowContext(ctx, `SELECT quiet FROM access_baselines WHERE forge = ? AND repo_full_name = ?`,
		string(forge), repo).Scan(&quiet)
	if err != nil && !errors.Is(err, sql.ErrNoRows) {
		return false, fmt.Errorf("settings: read access baseline quiet: %w", err)
	}

	return quiet, nil
}

// AccessBaseline is what the last good read of repo said. The bool is false
// when it has never been read.
func (s *Store) AccessBaseline(ctx context.Context, forge dashboard.Forge, repo string) (dashboard.AccessBaseline, bool, error) {
	var vis, keys, collabs string
	err := s.db.QueryRowContext(ctx, `
		SELECT visibility, key_ids, collaborators FROM access_baselines
		WHERE forge = ? AND repo_full_name = ?`, string(forge), repo).Scan(&vis, &keys, &collabs)
	if errors.Is(err, sql.ErrNoRows) {
		return dashboard.AccessBaseline{}, false, nil
	}
	if err != nil {
		return dashboard.AccessBaseline{}, false, fmt.Errorf("settings: read access baseline: %w", err)
	}
	b := dashboard.AccessBaseline{Visibility: dashboard.Visibility(vis)}
	if err := json.Unmarshal([]byte(keys), &b.KeyIDs); err != nil {
		return dashboard.AccessBaseline{}, false, fmt.Errorf("settings: decode access baseline keys: %w", err)
	}
	if err := json.Unmarshal([]byte(collabs), &b.Collaborators); err != nil {
		return dashboard.AccessBaseline{}, false, fmt.Errorf("settings: decode access baseline collaborators: %w", err)
	}

	return b, true, nil
}

// SaveAccessBaseline replaces repo's baseline, and ends its quiet.
func (s *Store) SaveAccessBaseline(ctx context.Context, forge dashboard.Forge, repo string, b dashboard.AccessBaseline) error {
	keys, err := json.Marshal(nonNil(b.KeyIDs))
	if err != nil {
		return fmt.Errorf("settings: encode access baseline keys: %w", err)
	}
	collabs, err := json.Marshal(nonNil(b.Collaborators))
	if err != nil {
		return fmt.Errorf("settings: encode access baseline collaborators: %w", err)
	}
	_, err = s.db.ExecContext(ctx, `
		INSERT INTO access_baselines (forge, repo_full_name, visibility, key_ids, collaborators)
		VALUES (?, ?, ?, ?, ?)
		ON CONFLICT (forge, repo_full_name) DO UPDATE SET
			visibility = excluded.visibility, key_ids = excluded.key_ids, collaborators = excluded.collaborators, quiet = 0`,
		string(forge), repo, string(b.Visibility), string(keys), string(collabs))
	if err != nil {
		return fmt.Errorf("settings: save access baseline: %w", err)
	}

	return nil
}

func nonNil(s []string) []string {
	if s == nil {
		return []string{}
	}

	return s
}

// pruneAccessBaselines deletes the baselines of a repository the forge no
// longer lists, by the same rule as goneAccessChanges: a forge with nothing
// tracked is left alone, so a failed read can't empty it.
func pruneAccessBaselines(ctx context.Context, tx *sql.Tx, tracked []dashboard.Repo) error {
	have := make(map[string]struct{}, len(tracked))
	forges := make(map[string]struct{})
	for _, r := range tracked {
		have[string(r.Forge)+"\x00"+strings.ToLower(r.FullName)] = struct{}{}
		forges[string(r.Forge)] = struct{}{}
	}
	if len(forges) == 0 {
		return nil
	}
	rows, err := tx.QueryContext(ctx, `SELECT forge, repo_full_name FROM access_baselines`)
	if err != nil {
		return fmt.Errorf("settings: list access baselines to prune: %w", err)
	}
	defer func() { _ = rows.Close() }()

	var gone [][2]string
	for rows.Next() {
		var forge, repo string
		if err := rows.Scan(&forge, &repo); err != nil {
			return fmt.Errorf("settings: scan access baseline to prune: %w", err)
		}
		if _, listed := forges[forge]; !listed {
			continue
		}
		if _, ok := have[forge+"\x00"+strings.ToLower(repo)]; !ok {
			gone = append(gone, [2]string{forge, repo})
		}
	}
	if err := rows.Err(); err != nil {
		return fmt.Errorf("settings: list access baselines to prune: %w", err)
	}
	_ = rows.Close()
	for _, g := range gone {
		if _, err := tx.ExecContext(ctx, `DELETE FROM access_baselines WHERE forge = ? AND repo_full_name = ?`, g[0], g[1]); err != nil {
			return fmt.Errorf("settings: prune access baseline: %w", err)
		}
	}

	return nil
}
