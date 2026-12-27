package settings

import (
	"context"
	"fmt"
)

// ownPullRequestsToldSchema is what was already told about the owner's own
// pull requests, so that a restart doesn't tell it again.
const ownPullRequestsToldSchema = `
	CREATE TABLE IF NOT EXISTS own_pull_requests_told (
		forge TEXT NOT NULL,
		repo_full_name TEXT NOT NULL,
		number INTEGER NOT NULL,
		kind TEXT NOT NULL,
		PRIMARY KEY (forge, repo_full_name, number, kind)
	);
`

// ownPullRequestsKept bounds the table: a closed pull request leaves its rows.
// Forgetting the oldest only risks telling it again.
const ownPullRequestsKept = 5000

// OwnPullRequestTold is one thing told about one of the owner's pull requests.
type OwnPullRequestTold struct {
	Forge  string
	Repo   string
	Number int
	Kind   string
}

// ClaimOwnPullRequest marks t as told, and says whether it was new.
func (s *Store) ClaimOwnPullRequest(ctx context.Context, t OwnPullRequestTold) (bool, error) {
	res, err := s.db.ExecContext(ctx, `
		INSERT OR IGNORE INTO own_pull_requests_told (forge, repo_full_name, number, kind) VALUES (?, ?, ?, ?)`,
		t.Forge, t.Repo, t.Number, t.Kind)
	if err != nil {
		return false, fmt.Errorf("settings: claim own pull request: %w", err)
	}
	added, err := res.RowsAffected()
	if err != nil || added == 0 {
		return false, err //nolint:wrapcheck // nil, or the driver's own
	}
	if _, err := s.db.ExecContext(ctx, `
		DELETE FROM own_pull_requests_told WHERE rowid <= (
			SELECT rowid FROM own_pull_requests_told ORDER BY rowid DESC LIMIT 1 OFFSET ?)`, ownPullRequestsKept); err != nil {
		return false, fmt.Errorf("settings: prune own pull requests: %w", err)
	}

	return true, nil
}

// OwnPullRequestsTold is everything told so far.
func (s *Store) OwnPullRequestsTold(ctx context.Context) (map[OwnPullRequestTold]bool, error) {
	rows, err := s.db.QueryContext(ctx,
		`SELECT forge, repo_full_name, number, kind FROM own_pull_requests_told`)
	if err != nil {
		return nil, fmt.Errorf("settings: read told pull requests: %w", err)
	}
	defer func() { _ = rows.Close() }()

	told := map[OwnPullRequestTold]bool{}
	for rows.Next() {
		var t OwnPullRequestTold
		if err := rows.Scan(&t.Forge, &t.Repo, &t.Number, &t.Kind); err != nil {
			return nil, fmt.Errorf("settings: read told pull requests: %w", err)
		}
		told[t] = true
	}
	if err := rows.Err(); err != nil {
		return nil, fmt.Errorf("settings: read told pull requests: %w", err)
	}

	return told, nil
}

// ForgetOwnPullRequest drops t, so that it is new if it happens again.
func (s *Store) ForgetOwnPullRequest(ctx context.Context, t OwnPullRequestTold) error {
	if _, err := s.db.ExecContext(ctx, `
		DELETE FROM own_pull_requests_told WHERE forge = ? AND repo_full_name = ? AND number = ? AND kind = ?`,
		t.Forge, t.Repo, t.Number, t.Kind); err != nil {
		return fmt.Errorf("settings: forget own pull request: %w", err)
	}

	return nil
}
