package settings

import (
	"context"
	"database/sql"
	"errors"
	"fmt"
	"time"
)

var errUnknownForge = errors.New("settings: unknown forge")

// DisconnectForge removes what signing in to forge, "github" or "forgejo",
// saved: the OAuth token pair, the account name, for GitHub the client id, plus
// the webhook fact counts, the dialog reads kept for it and its releases.
//
// GitHub's App installations are a connection of their own, so unlinking the
// account keeps them, and with any saved it keeps what was read for GitHub too.
//
// Forgejo's instance address and client id stay, since the owner typed both and
// signing in again needs them. It is one transaction, so a failure leaves it
// all in place. The other forge, the webhook token and secret and the rest of
// the settings stay, and no settings row is created. A link that is the only
// way in stays too: ErrLastWayIn.
func (s *Store) DisconnectForge(ctx context.Context, forge string) error {
	return s.disconnectForge(ctx, forge, false)
}

// DisconnectForgeWithoutPasskey is DisconnectForge for a session that began
// with a forge sign-in: it also refuses, with ErrPasskeyRequired, once a
// passkey is registered. The check and the delete are one transaction.
func (s *Store) DisconnectForgeWithoutPasskey(ctx context.Context, forge string) error {
	return s.disconnectForge(ctx, forge, true)
}

func (s *Store) disconnectForge(ctx context.Context, forge string, forgeSession bool) error {
	touch := `UPDATE settings SET updated_at = ?`
	switch forge {
	case "github":
	case "forgejo":
		touch = `UPDATE settings SET forgejo_account = '', updated_at = ?`
	default:
		return fmt.Errorf("%w: %q", errUnknownForge, forge)
	}

	return s.inWriteTx(ctx, "disconnect "+forge, func(tx *sql.Tx) error {
		if err := s.mayDisconnect(ctx, tx, forge, forgeSession); err != nil {
			return err
		}
		if _, err := tx.ExecContext(ctx, `DELETE FROM oauth_tokens WHERE forge = ?`, forge); err != nil {
			return err //nolint:wrapcheck // inWriteTx names the step
		}
		if _, err := tx.ExecContext(ctx, touch, time.Now().UTC()); err != nil {
			return err //nolint:wrapcheck // inWriteTx names the step
		}
		if forge == "github" {
			return unlinkGitHub(ctx, tx)
		}

		if err := forgetAccessLines(ctx, tx, forge); err != nil {
			return err
		}

		return forgetReads(ctx, tx, forge)
	})
}

// forgetAccessLines removes forge's access change lines, dismissed ones and
// their hides included: the next sign-in may be to another instance. GitHub's
// stay through a disconnect, since its webhook raised them and won't again.
func forgetAccessLines(ctx context.Context, tx *sql.Tx, forge string) error {
	if _, err := tx.ExecContext(ctx, `DELETE FROM access_changes WHERE forge = ?`, forge); err != nil {
		return err //nolint:wrapcheck // inWriteTx names the step
	}
	_, err := tx.ExecContext(ctx,
		`DELETE FROM hidden_needs_you WHERE kind = ? AND forge = ?`, string(HiddenAccessChange), forge)

	return err //nolint:wrapcheck // inWriteTx names the step
}

// unlinkGitHub drops the client id the token was granted to, and what was read
// for GitHub only when no installation is left to read it through.
func unlinkGitHub(ctx context.Context, tx *sql.Tx) error {
	if err := removeOAuthClientID(ctx, tx, "github"); err != nil {
		return err
	}

	var installations int
	if err := tx.QueryRowContext(ctx, `SELECT COUNT(*) FROM github_app_installations`).Scan(&installations); err != nil {
		return err //nolint:wrapcheck // inWriteTx names the step
	}
	if installations > 0 {
		return nil
	}

	return forgetReads(ctx, tx, "github")
}

// forgetReads removes what was read for forge. For GitHub, which by now has no
// installation, it also forgets which ones were listed or removed, so the next
// sign-in starts over.
func forgetReads(ctx context.Context, tx *sql.Tx, forge string) error {
	for _, statement := range []string{
		`DELETE FROM webhook_fact_counts WHERE forge = ?`,
		`DELETE FROM details_cache WHERE forge = ?`, `DELETE FROM releases WHERE forge = ?`,
		`DELETE FROM release_reads WHERE forge = ?`, `DELETE FROM push_mirror_failures WHERE forge = ?`, `DELETE FROM release_delivered WHERE forge = ?`,
		`DELETE FROM scheduled_runs WHERE forge = ?`,
		`DELETE FROM workflow_schedules WHERE forge = ?`, `DELETE FROM workflow_schedule_reads WHERE forge = ?`, `DELETE FROM access_baselines WHERE forge = ?`,
		`DELETE FROM milestones WHERE forge = ?`, `DELETE FROM milestone_reads WHERE forge = ?`, `DELETE FROM milestone_delivered WHERE forge = ?`,
	} {
		if _, err := tx.ExecContext(ctx, statement, forge); err != nil {
			return err //nolint:wrapcheck // inWriteTx names the step
		}
	}
	if forge != "github" {
		return nil
	}
	for _, statement := range []string{
		`DELETE FROM github_app_known_installations`,
		`DELETE FROM github_app_listing`,
		`DELETE FROM access_tokens_seen`,
	} {
		if _, err := tx.ExecContext(ctx, statement); err != nil {
			return err //nolint:wrapcheck // inWriteTx names the step
		}
	}

	return nil
}
