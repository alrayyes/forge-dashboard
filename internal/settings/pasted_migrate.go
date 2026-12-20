package settings

import (
	"context"
	"fmt"
	"log/slog"

	"github.com/alrayyes/forge-dashboard/internal/dbmigrate"
)

// PastedCredentialMigrationSteps delete what was typed into Settings before
// forges were connected by signing in: the Forgejo token and the GitHub App
// installation ID. The GitHub token stays, since Dependabot commands are posted
// with it. They go after InstallationMigrationSteps, which reads the ID.
func PastedCredentialMigrationSteps(log *slog.Logger) []dbmigrate.Step {
	return []dbmigrate.Step{{
		Name:   "delete the pasted Forgejo token and GitHub App installation ID",
		Tables: []string{"settings", "github_app_installations"},
		Run: func(ctx context.Context, tx dbmigrate.Tx) error {
			return deletePastedCredentials(ctx, tx, log)
		},
	}}
}

func deletePastedCredentials(ctx context.Context, tx dbmigrate.Tx, log *slog.Logger) error {
	if err := deletePastedInstallations(ctx, tx, log); err != nil {
		return err
	}
	for _, column := range []string{"forgejo_token", "github_app_installation_id"} {
		has, err := hasColumn(ctx, tx, "settings", column)
		if err != nil {
			return err
		}
		if !has {
			continue
		}
		// The names are constants of this file, never input.
		if _, err := tx.ExecContext(ctx, `ALTER TABLE settings DROP COLUMN `+column); err != nil {
			return fmt.Errorf("drop %s: %w", column, err)
		}
	}

	return nil
}

// deletePastedInstallations deletes the rows a typed ID made. Signing in and
// GitHub's webhook save the account's name with an installation, or record that
// GitHub listed it. A typed ID has neither. The ID isn't remembered as removed,
// so signing in can add it again.
func deletePastedInstallations(ctx context.Context, tx dbmigrate.Tx, log *slog.Logger) error {
	saved, err := hasColumn(ctx, tx, "github_app_installations", "installation_id")
	if err != nil || !saved {
		return err
	}
	listed, err := hasColumn(ctx, tx, "github_app_known_installations", "removed")
	if err != nil {
		return err
	}
	query := `DELETE FROM github_app_installations WHERE account_login = ''`
	if listed {
		query += ` AND installation_id NOT IN (SELECT installation_id FROM github_app_known_installations WHERE removed = 0)`
	}
	res, err := tx.ExecContext(ctx, query)
	if err != nil {
		return fmt.Errorf("delete the typed installations: %w", err)
	}
	n, _ := res.RowsAffected()
	log.Info("migrate: typed installation IDs deleted", slog.Int64("rows", n))

	return nil
}

// hasColumn is false for a table that doesn't exist too.
func hasColumn(ctx context.Context, tx dbmigrate.Tx, table, column string) (bool, error) {
	var n int
	if err := tx.QueryRowContext(ctx,
		`SELECT count(*) FROM pragma_table_info(?) WHERE name = ?`, table, column).Scan(&n); err != nil {
		return false, fmt.Errorf("look at %s: %w", table, err)
	}

	return n > 0, nil
}
