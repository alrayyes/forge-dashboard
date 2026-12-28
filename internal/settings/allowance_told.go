package settings

import (
	"context"
	"fmt"
)

// allowanceToldSchema is which accounts were told, in which month, that their
// included Actions use runs low.
const allowanceToldSchema = `
	CREATE TABLE IF NOT EXISTS allowance_told (
		account TEXT NOT NULL,
		month TEXT NOT NULL,
		PRIMARY KEY (account, month)
	);
`

// ClaimAllowanceNotice marks account as told for month ("2006-01"), and says
// whether that was new. Earlier months are dropped.
func (s *Store) ClaimAllowanceNotice(ctx context.Context, account, month string) (bool, error) {
	if _, err := s.db.ExecContext(ctx, `DELETE FROM allowance_told WHERE month < ?`, month); err != nil {
		return false, fmt.Errorf("settings: prune allowance notices: %w", err)
	}
	res, err := s.db.ExecContext(ctx, `INSERT OR IGNORE INTO allowance_told (account, month) VALUES (?, ?)`, account, month)
	if err != nil {
		return false, fmt.Errorf("settings: claim allowance notice: %w", err)
	}
	added, err := res.RowsAffected()

	return added > 0, err //nolint:wrapcheck // nil, or the driver's own
}

// AllowancesTold is the accounts told for month.
func (s *Store) AllowancesTold(ctx context.Context, month string) (map[string]bool, error) {
	rows, err := s.db.QueryContext(ctx, `SELECT account FROM allowance_told WHERE month = ?`, month)
	if err != nil {
		return nil, fmt.Errorf("settings: read allowance notices: %w", err)
	}
	defer func() { _ = rows.Close() }()

	told := map[string]bool{}
	for rows.Next() {
		var account string
		if err := rows.Scan(&account); err != nil {
			return nil, fmt.Errorf("settings: read allowance notices: %w", err)
		}
		told[account] = true
	}
	if err := rows.Err(); err != nil {
		return nil, fmt.Errorf("settings: read allowance notices: %w", err)
	}

	return told, nil
}
