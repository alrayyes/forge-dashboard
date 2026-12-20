// Package dbmigrate runs ordered, one-way schema steps against the SQLite
// database. A one-row schema_version table records how many steps have been
// applied; each pending step runs in its own transaction, so a failure leaves
// the database at the last step that completed. Before the first pending step
// on a database that holds data, the database is copied aside.
package dbmigrate

import (
	"context"
	"database/sql"
	"errors"
	"fmt"
	"log/slog"
	"os"
	"time"
)

// ErrNewerDatabase is returned when the database was migrated by a newer release.
var ErrNewerDatabase = errors.New("database is newer than this release")

// ErrOlderDatabase is returned when a pending step was removed from this
// release, so the database can't be brought up to date by it.
var ErrOlderDatabase = errors.New("database is older than this release")

// ErrDanglingForeignKey is returned when a step leaves a row pointing at nothing.
var ErrDanglingForeignKey = errors.New("foreign key check failed: a row points at nothing")

// Tx is what a step runs its statements through. It is the open transaction
// the step commits in; a step must not commit or roll it back itself.
type Tx interface {
	ExecContext(ctx context.Context, query string, args ...any) (sql.Result, error)
	QueryContext(ctx context.Context, query string, args ...any) (*sql.Rows, error)
	QueryRowContext(ctx context.Context, query string, args ...any) *sql.Row
}

// Step is one schema change.
type Step struct {
	Name string
	// Tables are the tables the step creates or rewrites. After it runs, the
	// foreign keys of those tables and of every table that references one of
	// them are checked, so a dangling key in an unrelated table can't block it.
	// Only declared keys count: a table with none can't fail the check. Empty
	// means every table.
	Tables []string
	// Preflight, when set, runs before the backup and before anything is
	// written. It only reads. A step that is bound to refuse says so here, so a
	// refused start leaves no backup behind and writes nothing.
	Preflight func(ctx context.Context, q Tx) error
	Run       func(ctx context.Context, tx Tx) error
}

// Removed is the slot of a step whose code is gone. A step's position is its
// version number, so the slot stays and no number is reused. A database that
// still needs it is refused before anything is written; release names the one
// that still runs it.
func Removed(release string) Step {
	refuse := func() error {
		return fmt.Errorf("%w: run %s first, then start this release", ErrOlderDatabase, release)
	}

	return Step{
		Name:      "removed",
		Preflight: func(context.Context, Tx) error { return refuse() },
		Run:       func(context.Context, Tx) error { return refuse() },
	}
}

// Result says what Run did.
type Result struct {
	// Applied is how many steps ran this start.
	Applied int
	// BackupPath is the copy taken before the first step, empty when none was needed.
	BackupPath string
}

// Run brings the database up to len(steps). A database with no tables at all is
// fresh: it is stamped as current without running anything, because the stores
// create their tables in the newest shape. A database stamped with more steps
// than this binary knows is refused, since an older binary must not guess at a
// newer schema.
func Run(ctx context.Context, db *sql.DB, dbPath string, steps []Step, log *slog.Logger) (Result, error) {
	conn, err := db.Conn(ctx)
	if err != nil {
		return Result{}, fmt.Errorf("migrate: take a connection: %w", err)
	}
	defer func() { _ = conn.Close() }()

	current, fresh, err := readVersion(ctx, conn)
	if err != nil {
		return Result{}, err
	}
	if fresh {
		if err := setVersion(ctx, conn, len(steps)); err != nil {
			return Result{}, err
		}
		log.Info("migrate: new database stamped", slog.Int("version", len(steps)))

		return Result{}, nil
	}
	if current > len(steps) {
		return Result{}, fmt.Errorf("migrate: %w: schema version %d, this release knows %d; run the newer release or restore a backup", ErrNewerDatabase, current, len(steps))
	}
	if current == len(steps) {
		return Result{}, nil
	}

	if err := preflight(ctx, conn, steps[current:]); err != nil {
		return Result{}, err
	}

	var res Result
	res.BackupPath, err = backUp(ctx, conn, dbPath)
	if err != nil {
		return Result{}, err
	}

	restore, err := suspendForeignKeys(ctx, conn)
	if err != nil {
		res.dropUnneededBackup()

		return Result{}, err
	}
	defer restore()

	for i := current; i < len(steps); i++ {
		if err := apply(ctx, conn, i+1, steps[i]); err != nil {
			res.dropUnneededBackup()

			return res, err
		}
		res.Applied++
		log.Info("migrate: step applied", slog.String("step", steps[i].Name), slog.Int("version", i+1))
	}

	return res, nil
}

// dropUnneededBackup removes the copy when no step has committed. The failed
// step rolled back, so the copy holds what the file holds, and a start that keeps
// failing would add one, with every secret in it, per restart.
func (r *Result) dropUnneededBackup() {
	if r.Applied > 0 || r.BackupPath == "" {
		return
	}
	_ = os.Remove(r.BackupPath)
	r.BackupPath = ""
}

// preflight runs the read-only refusals of the pending steps.
func preflight(ctx context.Context, conn *sql.Conn, pending []Step) error {
	for _, step := range pending {
		if step.Preflight == nil {
			continue
		}
		if err := step.Preflight(ctx, conn); err != nil {
			return fmt.Errorf("migrate: step %q: %w", step.Name, err)
		}
	}

	return nil
}

// readVersion returns the stored version. fresh is true when the database has
// no tables, so there is nothing to migrate.
func readVersion(ctx context.Context, conn *sql.Conn) (version int, fresh bool, err error) {
	var tables int
	if err := conn.QueryRowContext(ctx,
		`SELECT count(*) FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%'`,
	).Scan(&tables); err != nil {
		return 0, false, fmt.Errorf("migrate: look for tables: %w", err)
	}
	if tables == 0 {
		return 0, true, nil
	}
	// Read only. The backup comes next and must see the database as it was, and
	// the first write happens inside the first step's transaction.
	var stamped int
	if err := conn.QueryRowContext(ctx,
		`SELECT count(*) FROM sqlite_master WHERE type = 'table' AND name = 'schema_version'`,
	).Scan(&stamped); err != nil {
		return 0, false, fmt.Errorf("migrate: look for schema_version: %w", err)
	}
	if stamped == 0 {
		return 0, false, nil
	}
	err = conn.QueryRowContext(ctx, `SELECT version FROM schema_version`).Scan(&version)
	if errors.Is(err, sql.ErrNoRows) {
		// Tables exist but nothing was ever stamped: the database predates the runner.
		return 0, false, nil
	}
	if err != nil {
		return 0, false, fmt.Errorf("migrate: read schema_version: %w", err)
	}

	return version, false, nil
}

func setVersion(ctx context.Context, conn *sql.Conn, version int) error {
	return inTransaction(ctx, conn, "stamp", func() error { return writeVersion(ctx, conn, version) })
}

func writeVersion(ctx context.Context, tx Tx, version int) error {
	if _, err := tx.ExecContext(ctx, `CREATE TABLE IF NOT EXISTS schema_version (version INTEGER NOT NULL)`); err != nil {
		return fmt.Errorf("migrate: create schema_version: %w", err)
	}
	if _, err := tx.ExecContext(ctx, `DELETE FROM schema_version`); err != nil {
		return fmt.Errorf("migrate: write schema_version: %w", err)
	}
	if _, err := tx.ExecContext(ctx, `INSERT INTO schema_version (version) VALUES (?)`, version); err != nil {
		return fmt.Errorf("migrate: write schema_version: %w", err)
	}

	return nil
}

// apply runs one step, checks no foreign key dangles, and records the version,
// all in one transaction.
func apply(ctx context.Context, conn *sql.Conn, version int, step Step) error {
	return inTransaction(ctx, conn, step.Name, func() error {
		if err := step.Run(ctx, conn); err != nil {
			return fmt.Errorf("migrate: step %q: %w", step.Name, err)
		}
		if err := checkForeignKeys(ctx, conn, step.Tables); err != nil {
			return fmt.Errorf("migrate: step %q: %w", step.Name, err)
		}

		return writeVersion(ctx, conn, version)
	})
}

// inTransaction runs fn between BEGIN IMMEDIATE and COMMIT on conn. IMMEDIATE
// takes the write lock up front. A deferred transaction that read first and
// wrote later could fail with SQLITE_BUSY_SNAPSHOT when another connection
// wrote in between, halfway through a rebuild. database/sql's BeginTx can't
// ask for it, so the statements go through the connection directly.
func inTransaction(ctx context.Context, conn *sql.Conn, name string, fn func() error) (err error) {
	if _, err := conn.ExecContext(ctx, `BEGIN IMMEDIATE`); err != nil {
		return fmt.Errorf("migrate: begin %q: %w", name, err)
	}
	committed := false
	defer func() {
		if !committed {
			// A failed rollback may leave the transaction open on a pooled
			// connection, so it is reported next to the error that caused it.
			if _, rbErr := conn.ExecContext(context.WithoutCancel(ctx), `ROLLBACK`); rbErr != nil {
				err = errors.Join(err, fmt.Errorf("migrate: rollback %q: %w", name, rbErr))
			}
		}
	}()

	if err := fn(); err != nil {
		return err
	}
	if _, err := conn.ExecContext(ctx, `COMMIT`); err != nil {
		return fmt.Errorf("migrate: commit %q: %w", name, err)
	}
	committed = true

	return nil
}

func checkForeignKeys(ctx context.Context, tx Tx, tables []string) error {
	if len(tables) == 0 {
		return firstViolation(ctx, tx, `SELECT count(*) FROM pragma_foreign_key_check`)
	}
	for _, table := range tables {
		var exists int
		if err := tx.QueryRowContext(ctx, `SELECT count(*) FROM sqlite_master WHERE type = 'table' AND name = ?`, table).Scan(&exists); err != nil {
			return fmt.Errorf("foreign key check: %w", err)
		}
		if exists == 0 {
			continue // a table the step left to the store to create
		}
		if err := firstViolation(ctx, tx, `SELECT count(*) FROM pragma_foreign_key_check(?)`, table); err != nil {
			return err
		}
		// Rows in tables that point at this one dangle when the step removed
		// or rekeyed what they pointed at.
		referrers, err := referencing(ctx, tx, table)
		if err != nil {
			return err
		}
		for _, referrer := range referrers {
			if err := firstViolation(ctx, tx, `SELECT count(*) FROM pragma_foreign_key_check(?)`, referrer); err != nil {
				return err
			}
		}
	}

	return nil
}

// referencing lists the tables that declare a foreign key to table.
func referencing(ctx context.Context, tx Tx, table string) ([]string, error) {
	rows, err := tx.QueryContext(ctx,
		`SELECT DISTINCT m.name FROM sqlite_master m, pragma_foreign_key_list(m.name) f
		 WHERE m.type = 'table' AND f."table" = ? COLLATE NOCASE`, table)
	if err != nil {
		return nil, fmt.Errorf("foreign key check: %w", err)
	}
	defer func() { _ = rows.Close() }()

	var names []string
	for rows.Next() {
		var name string
		if err := rows.Scan(&name); err != nil {
			return nil, fmt.Errorf("foreign key check: %w", err)
		}
		names = append(names, name)
	}
	if err := rows.Err(); err != nil {
		return nil, fmt.Errorf("foreign key check: %w", err)
	}

	return names, nil
}

func firstViolation(ctx context.Context, tx Tx, query string, args ...any) error {
	var n int
	if err := tx.QueryRowContext(ctx, query, args...).Scan(&n); err != nil {
		return fmt.Errorf("foreign key check: %w", err)
	}
	if n > 0 {
		return ErrDanglingForeignKey
	}

	return nil
}

// suspendForeignKeys switches enforcement off on this connection when it is on,
// as SQLite's table-rebuild procedure requires (DROP TABLE would otherwise
// cascade), and returns the function that puts it back. The pragma is a no-op
// inside a transaction, so it is set here, outside any.
func suspendForeignKeys(ctx context.Context, conn *sql.Conn) (func(), error) {
	var on int
	if err := conn.QueryRowContext(ctx, `PRAGMA foreign_keys`).Scan(&on); err != nil {
		return nil, fmt.Errorf("migrate: read foreign_keys: %w", err)
	}
	if on == 0 {
		return func() {}, nil
	}
	if _, err := conn.ExecContext(ctx, `PRAGMA foreign_keys = OFF`); err != nil {
		return nil, fmt.Errorf("migrate: switch foreign_keys off: %w", err)
	}

	return func() { _, _ = conn.ExecContext(context.WithoutCancel(ctx), `PRAGMA foreign_keys = ON`) }, nil
}

// backUp copies the database next to the original. The copy holds every secret
// the database does, so the file is created 0600 before SQLite writes to it
// (VACUUM INTO accepts an existing empty file). O_EXCL makes a name clash fail
// instead of overwriting an earlier backup.
func backUp(ctx context.Context, conn *sql.Conn, dbPath string) (string, error) {
	path := fmt.Sprintf("%s.before-migration-%s", dbPath, time.Now().UTC().Format("20060102T150405.000000000Z"))
	f, err := os.OpenFile(path, os.O_CREATE|os.O_EXCL|os.O_WRONLY, 0o600) //nolint:gosec // path is the configured database path plus a fixed suffix
	if err != nil {
		return "", fmt.Errorf("migrate: create the backup: %w", err)
	}
	if err := f.Close(); err != nil {
		return "", fmt.Errorf("migrate: create the backup: %w", err)
	}
	if _, err := conn.ExecContext(ctx, `VACUUM INTO ?`, path); err != nil {
		_ = os.Remove(path)

		return "", fmt.Errorf("migrate: back up the database: %w", err)
	}

	return path, nil
}
