package settings

import (
	"context"
	"fmt"
)

// approvalWaitsSchema is the waits for approval already told, so that a
// restart doesn't tell them again.
const approvalWaitsSchema = `
	CREATE TABLE IF NOT EXISTS approval_waits_told (
		wait TEXT PRIMARY KEY
	);
`

// approvalWaitsKept bounds the table. It is far more than can wait at once;
// forgetting the oldest only risks telling it again.
const approvalWaitsKept = 1000

// ClaimApprovalWait marks wait as told, and says whether it was new.
func (s *Store) ClaimApprovalWait(ctx context.Context, wait string) (bool, error) {
	res, err := s.db.ExecContext(ctx, `INSERT OR IGNORE INTO approval_waits_told (wait) VALUES (?)`, wait)
	if err != nil {
		return false, fmt.Errorf("settings: claim approval wait: %w", err)
	}
	added, err := res.RowsAffected()
	if err != nil || added == 0 {
		return false, err //nolint:wrapcheck // nil, or the driver's own
	}
	if _, err := s.db.ExecContext(ctx, `
		DELETE FROM approval_waits_told WHERE rowid <= (
			SELECT rowid FROM approval_waits_told ORDER BY rowid DESC LIMIT 1 OFFSET ?)`, approvalWaitsKept); err != nil {
		return false, fmt.Errorf("settings: prune approval waits: %w", err)
	}

	return true, nil
}

// ForgetApprovalWaits drops every wait that starts with prefix.
func (s *Store) ForgetApprovalWaits(ctx context.Context, prefix string) error {
	if _, err := s.db.ExecContext(ctx,
		`DELETE FROM approval_waits_told WHERE substr(wait, 1, length(?1)) = ?1`, prefix); err != nil {
		return fmt.Errorf("settings: forget approval waits: %w", err)
	}

	return nil
}
