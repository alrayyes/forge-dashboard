package settings

import (
	"context"
	"fmt"
)

// failedDeploymentsToldSchema is the environments whose failure was already
// told, so that a restart doesn't tell it again.
const failedDeploymentsToldSchema = `
	CREATE TABLE IF NOT EXISTS failed_deployments_told (
		forge TEXT NOT NULL,
		repo_full_name TEXT NOT NULL,
		environment TEXT NOT NULL,
		PRIMARY KEY (forge, repo_full_name, environment)
	);
`

// failedDeploymentsKept bounds the table: an environment that is torn down
// while failed leaves its row.
const failedDeploymentsKept = 5000

// FailedDeploymentTold is one environment whose failure was told.
type FailedDeploymentTold struct {
	Forge       string
	Repo        string
	Environment string
}

// ClaimFailedDeployment marks t as told, and says whether it was new.
func (s *Store) ClaimFailedDeployment(ctx context.Context, t FailedDeploymentTold) (bool, error) {
	res, err := s.db.ExecContext(ctx, `
		INSERT OR IGNORE INTO failed_deployments_told (forge, repo_full_name, environment) VALUES (?, ?, ?)`,
		t.Forge, t.Repo, t.Environment)
	if err != nil {
		return false, fmt.Errorf("settings: claim failed deployment: %w", err)
	}
	added, err := res.RowsAffected()
	if err != nil || added == 0 {
		return false, err //nolint:wrapcheck // nil, or the driver's own
	}
	if _, err := s.db.ExecContext(ctx, `
		DELETE FROM failed_deployments_told WHERE rowid <= (
			SELECT rowid FROM failed_deployments_told ORDER BY rowid DESC LIMIT 1 OFFSET ?)`, failedDeploymentsKept); err != nil {
		return false, fmt.Errorf("settings: prune failed deployments: %w", err)
	}

	return true, nil
}

// FailedDeploymentsTold is every environment told and not yet succeeded.
func (s *Store) FailedDeploymentsTold(ctx context.Context) (map[FailedDeploymentTold]bool, error) {
	rows, err := s.db.QueryContext(ctx,
		`SELECT forge, repo_full_name, environment FROM failed_deployments_told`)
	if err != nil {
		return nil, fmt.Errorf("settings: read told deployments: %w", err)
	}
	defer func() { _ = rows.Close() }()

	told := map[FailedDeploymentTold]bool{}
	for rows.Next() {
		var t FailedDeploymentTold
		if err := rows.Scan(&t.Forge, &t.Repo, &t.Environment); err != nil {
			return nil, fmt.Errorf("settings: read told deployments: %w", err)
		}
		told[t] = true
	}
	if err := rows.Err(); err != nil {
		return nil, fmt.Errorf("settings: read told deployments: %w", err)
	}

	return told, nil
}

// ForgetFailedDeployment drops t, so that its next failure is new.
func (s *Store) ForgetFailedDeployment(ctx context.Context, t FailedDeploymentTold) error {
	if _, err := s.db.ExecContext(ctx, `
		DELETE FROM failed_deployments_told WHERE forge = ? AND repo_full_name = ? AND environment = ?`,
		t.Forge, t.Repo, t.Environment); err != nil {
		return fmt.Errorf("settings: forget failed deployment: %w", err)
	}

	return nil
}
