package settings

import (
	"context"
	"database/sql"
	"fmt"
	"time"

	"github.com/alrayyes/forge-dashboard/internal/dashboard"
)

// accessTokensSchema is the organizations' access tokens seen with an expiry,
// so one GitHub stops listing once expired still shows, and the warnings
// already notified.
//
//nolint:gosec // G101: table names, not a credential.
const accessTokensSchema = `
	CREATE TABLE IF NOT EXISTS access_tokens_seen (
		org TEXT NOT NULL,
		token_id INTEGER NOT NULL,
		name TEXT NOT NULL,
		owner TEXT NOT NULL,
		expires_at TEXT NOT NULL,
		PRIMARY KEY (org, token_id)
	);
	CREATE TABLE IF NOT EXISTS access_tokens_told (
		token TEXT PRIMARY KEY
	);
`

// accessTokenNoticesKept bounds the told table.
const accessTokenNoticesKept = 2000

// AccessTokens is what is remembered of org's tokens.
func (s *Store) AccessTokens(ctx context.Context, org string) ([]dashboard.AccessToken, error) {
	rows, err := s.db.QueryContext(ctx,
		`SELECT token_id, name, owner, expires_at FROM access_tokens_seen WHERE org = ? ORDER BY token_id`, org)
	if err != nil {
		return nil, fmt.Errorf("settings: list access tokens: %w", err)
	}
	defer func() { _ = rows.Close() }()
	out := []dashboard.AccessToken{}
	for rows.Next() {
		t := dashboard.AccessToken{Org: org}
		var expires string
		if err := rows.Scan(&t.ID, &t.Name, &t.Owner, &expires); err != nil {
			return nil, fmt.Errorf("settings: read access token: %w", err)
		}
		if t.ExpiresAt, err = time.Parse(time.RFC3339, expires); err != nil {
			return nil, fmt.Errorf("settings: read access token expiry: %w", err)
		}
		out = append(out, t)
	}
	if err := rows.Err(); err != nil {
		return nil, fmt.Errorf("settings: list access tokens: %w", err)
	}

	return out, nil
}

// SaveAccessTokens replaces what is remembered of org's tokens.
func (s *Store) SaveAccessTokens(ctx context.Context, org string, tokens []dashboard.AccessToken) error {
	return s.inWriteTx(ctx, "save access tokens", func(tx *sql.Tx) error {
		if _, err := tx.ExecContext(ctx, `DELETE FROM access_tokens_seen WHERE org = ?`, org); err != nil {
			return err //nolint:wrapcheck // inWriteTx names the step
		}
		for _, t := range tokens {
			if _, err := tx.ExecContext(ctx,
				`INSERT OR REPLACE INTO access_tokens_seen (org, token_id, name, owner, expires_at) VALUES (?, ?, ?, ?, ?)`,
				org, t.ID, t.Name, t.Owner, t.ExpiresAt.UTC().Format(time.RFC3339)); err != nil {
				return err //nolint:wrapcheck // inWriteTx names the step
			}
		}

		return nil
	})
}

// ClaimAccessTokenNotice marks the warning about org's token, named by its hide
// ID, as told, and says whether it was new.
func (s *Store) ClaimAccessTokenNotice(ctx context.Context, org, hideID string) (bool, error) {
	res, err := s.db.ExecContext(ctx, `INSERT OR IGNORE INTO access_tokens_told (token) VALUES (?)`, org+" "+hideID)
	if err != nil {
		return false, fmt.Errorf("settings: claim access token notice: %w", err)
	}
	added, err := res.RowsAffected()
	if err != nil || added == 0 {
		return false, err //nolint:wrapcheck // nil, or the driver's own
	}
	if _, err := s.db.ExecContext(ctx, `
		DELETE FROM access_tokens_told WHERE rowid <= (
			SELECT rowid FROM access_tokens_told ORDER BY rowid DESC LIMIT 1 OFFSET ?)`, accessTokenNoticesKept); err != nil {
		return false, fmt.Errorf("settings: prune access token notices: %w", err)
	}

	return true, nil
}
