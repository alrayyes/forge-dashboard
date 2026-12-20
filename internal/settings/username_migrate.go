package settings

import (
	"context"
	"fmt"
	"log/slog"

	"github.com/alrayyes/forge-dashboard/internal/dbmigrate"
)

// UsernameMigrationSteps delete the usernames typed into Settings to read a
// forge's public repositories. Signing in wrote the Forgejo account's name into
// the same column, so that one is kept, under a name that says what it is. The
// step goes after PastedCredentialMigrationSteps, the last one that reads the
// shape it changes.
func UsernameMigrationSteps(log *slog.Logger) []dbmigrate.Step {
	return []dbmigrate.Step{{
		Name:   "delete the saved forge usernames",
		Tables: []string{"settings"},
		Run: func(ctx context.Context, tx dbmigrate.Tx) error {
			return deleteSavedUsernames(ctx, tx, log)
		},
	}}
}

func deleteSavedUsernames(ctx context.Context, tx dbmigrate.Tx, log *slog.Logger) error {
	has, err := hasColumn(ctx, tx, "settings", "github_username")
	if err != nil {
		return err
	}
	if has {
		if _, err := tx.ExecContext(ctx, `ALTER TABLE settings DROP COLUMN github_username`); err != nil {
			return fmt.Errorf("drop github_username: %w", err)
		}
	}

	return keepOnlySignedInForgejoName(ctx, tx, log)
}

// keepOnlySignedInForgejoName renames forgejo_username to forgejo_account,
// blanking it first unless a Forgejo account is linked.
func keepOnlySignedInForgejoName(ctx context.Context, tx dbmigrate.Tx, log *slog.Logger) error {
	has, err := hasColumn(ctx, tx, "settings", "forgejo_username")
	if err != nil || !has {
		return err
	}
	signInSaved, err := hasColumn(ctx, tx, "oauth_tokens", "forge")
	if err != nil {
		return err
	}
	query := `UPDATE settings SET forgejo_username = ''`
	if signInSaved {
		query += ` WHERE NOT EXISTS (SELECT 1 FROM oauth_tokens WHERE forge = 'forgejo')`
	}
	res, err := tx.ExecContext(ctx, query)
	if err != nil {
		return fmt.Errorf("blank the typed Forgejo username: %w", err)
	}
	if _, err := tx.ExecContext(ctx, `ALTER TABLE settings RENAME COLUMN forgejo_username TO forgejo_account`); err != nil {
		return fmt.Errorf("rename forgejo_username: %w", err)
	}
	n, _ := res.RowsAffected()
	log.Info("migrate: saved usernames deleted", slog.Int64("unlinkedRows", n))

	return nil
}
