package main

import (
	"context"
	"database/sql"
	"errors"
	"flag"
	"fmt"
	"io"
	"log/slog"
	"os"
	"time"

	"github.com/alrayyes/forge-dashboard/internal/auth"
	"github.com/alrayyes/forge-dashboard/internal/settings"
)

// errResetNeedsYes is returned when the dashboard has an owner and the
// operator did not pass --yes. The reset signs the owner out everywhere, so it
// is never a default.
var errResetNeedsYes = errors.New("the dashboard has an owner: re-run with --yes to reset their sign-in")

// resetOptions are the flags of `forge-dashboard reset-passkeys`.
type resetOptions struct {
	// Yes confirms resetting an owner.
	Yes bool
	// Tokens also revokes the owner's API tokens.
	Tokens bool
}

func parseResetOptions(args []string) (resetOptions, error) {
	var opts resetOptions

	fs := flag.NewFlagSet("reset-passkeys", flag.ContinueOnError)
	fs.BoolVar(&opts.Yes, "yes", false, "confirm resetting the owner's sign-in")
	fs.BoolVar(&opts.Tokens, "tokens", false, "also revoke the owner's API tokens")

	if err := fs.Parse(args); err != nil {
		return resetOptions{}, fmt.Errorf("reset-passkeys: %w", err)
	}

	return opts, nil
}

// runResetPasskeys is the subcommand: it needs the database and nothing else
// the server sets up, so it runs from `docker exec` on the host with the same
// DB_PATH as the server. Operator access to the host is what authorises it.
func runResetPasskeys(args []string) error {
	opts, err := parseResetOptions(args)
	if err != nil {
		return err
	}

	// The upgrade runs first, as at server start: on a database from before the
	// user id was dropped, the reset's deletes would reach every user's rows. The
	// upgrade refuses what the server would refuse, so nothing is touched then.
	db, err := openUpgradedDatabase(context.Background())
	if err != nil {
		return err
	}
	defer func() { _ = db.Close() }()

	return resetPasskeys(context.Background(), db, envOr("DB_PATH", "/data/forge-dashboard.db"), opts, os.Stdout, slog.Default())
}

// resetPasskeys clears the owner's passkeys, turns forge sign-in off and prints
// the one-time setup code the next owner has to enter. The next passkey attaches
// to the same user row, so every saved setting and the webhook token survive.
// The database is copied aside first. Run again while the board still waits, it
// prints a new code. Nothing happens on a board that never had an owner.
//
// The code goes to out, never to the log.
func resetPasskeys(ctx context.Context, db *sql.DB, dbPath string, opts resetOptions, out io.Writer, log *slog.Logger) error {
	store := auth.NewStore(db)
	if err := store.Init(ctx); err != nil {
		return fmt.Errorf("init auth store: %w", err)
	}

	// No key: revoking sign-in seals nothing, and recovery mustn't need one.
	links := settings.NewStore(db, nil)
	if err := links.Init(ctx); err != nil {
		return fmt.Errorf("init settings store: %w", err)
	}
	store.SetOnReset(links.RevokeSignIns)

	owned, err := store.HasOwner(ctx)
	if err != nil {
		return fmt.Errorf("reset-passkeys: look for the owner: %w", err)
	}
	if !owned {
		return newSetupCode(ctx, store, out, log)
	}
	owner, err := store.Owner(ctx)
	if err != nil {
		return fmt.Errorf("reset-passkeys: find the owner: %w", err)
	}

	if !opts.Yes {
		_, _ = fmt.Fprintf(out, "User %q has %d passkey(s). Resetting signs the owner out everywhere, turns forge sign-in off and prints a setup code for the next sign-in.\nRe-run with --yes to go ahead.\n",
			owner.Username, len(owner.Credentials))

		return errResetNeedsYes
	}

	backup, err := backUpBeforeReset(ctx, db, dbPath)
	if err != nil {
		return err
	}

	res, err := store.ResetPasskeys(ctx, opts.Tokens)
	if err != nil {
		return fmt.Errorf("reset-passkeys: %w", err)
	}

	log.Warn("reset-passkeys: cleared the owner's passkeys",
		slog.String("username", res.Username),
		slog.Int("passkeys", res.Passkeys),
		slog.Int("sessions", res.Sessions),
		slog.Int("api_tokens_revoked", res.Tokens),
		slog.String("backup", backup))

	_, _ = fmt.Fprintf(out, "Cleared %d passkey(s) and %d session(s) for %q; %d API token(s) revoked. Backup: %s\n"+
		"Settings are kept. Forge sign-in is off until you turn it on again.\n",
		res.Passkeys, res.Sessions, res.Username, res.Tokens, backup)
	printSetupCode(out, res.SetupCode)

	return nil
}

// newSetupCode replaces the code of a reset board nobody has taken yet. It needs
// no --yes: there is no sign-in left to lose.
func newSetupCode(ctx context.Context, store *auth.Store, out io.Writer, log *slog.Logger) error {
	waiting, err := store.AwaitingSetup(ctx)
	if err != nil {
		return fmt.Errorf("reset-passkeys: look for a waiting setup: %w", err)
	}
	if !waiting {
		_, _ = fmt.Fprintln(out, "Nothing to reset: the dashboard has no owner, so registration is already open.")

		return nil
	}
	code, err := store.NewSetupCode(ctx)
	if err != nil {
		return fmt.Errorf("reset-passkeys: %w", err)
	}
	log.Warn("reset-passkeys: issued a new setup code")
	_, _ = fmt.Fprintln(out, "This board was already reset. The earlier code no longer works.")
	printSetupCode(out, code)

	return nil
}

func printSetupCode(out io.Writer, code string) {
	_, _ = fmt.Fprintf(out, "\nSetup code: %s\n\nOpen the site and enter it. It works once.\n", code)
}

// backUpBeforeReset copies the database next to the original. The copy holds
// every secret the database does, so the file is created 0600 before SQLite
// writes to it (VACUUM INTO accepts an existing empty file). O_EXCL makes a
// name clash fail instead of overwriting an earlier backup.
func backUpBeforeReset(ctx context.Context, db *sql.DB, dbPath string) (string, error) {
	path := fmt.Sprintf("%s.before-reset-passkeys-%s", dbPath, time.Now().UTC().Format("20060102T150405.000000000Z"))

	f, err := os.OpenFile(path, os.O_CREATE|os.O_EXCL|os.O_WRONLY, 0o600) //nolint:gosec // path is the configured database path plus a fixed suffix
	if err != nil {
		return "", fmt.Errorf("reset-passkeys: create the backup: %w", err)
	}
	if err := f.Close(); err != nil {
		return "", fmt.Errorf("reset-passkeys: create the backup: %w", err)
	}
	if _, err := db.ExecContext(ctx, `VACUUM INTO ?`, path); err != nil {
		_ = os.Remove(path)

		return "", fmt.Errorf("reset-passkeys: back up the database: %w", err)
	}

	return path, nil
}
