// Package sqlinterleave lets a test run something at a chosen point inside
// another caller's database work, so an overlap between two writers happens
// every time instead of when the scheduler feels like it. Only tests import it.
package sqlinterleave

import (
	"context"
	"database/sql"
	"database/sql/driver"
	"errors"
	"fmt"
	"strings"
	"sync"

	_ "modernc.org/sqlite" // the driver being wrapped
)

// Point picks a moment in a connection's work. op is "begin", "committed",
// "exec" or "query", and query is the statement for the last two.
type Point func(op, query string) bool

// BeforeSettingsWrite is the moment before a save starts writing: the start of
// a transaction, or a statement writing the settings row on its own.
func BeforeSettingsWrite(op, query string) bool {
	return op == "begin" || strings.Contains(query, "INTO settings")
}

// AfterCommit is the moment a transaction has just committed.
func AfterCommit(op, _ string) bool { return op == "committed" }

// Gate holds at most one armed hook.
type Gate struct {
	mu    sync.Mutex
	point Point
	run   func()
}

// Arm runs run once, on the goroutine that first reaches point. That caller
// waits for it, and run's own database work does not set it off again.
func (g *Gate) Arm(point Point, run func()) {
	g.mu.Lock()
	defer g.mu.Unlock()

	g.point, g.run = point, run
}

// Pending reports whether an armed hook has still not run.
func (g *Gate) Pending() bool {
	g.mu.Lock()
	defer g.mu.Unlock()

	return g.run != nil
}

func (g *Gate) reach(op, query string) {
	g.mu.Lock()
	var run func()
	if g.run != nil && g.point(op, query) {
		run, g.run = g.run, nil
	}
	g.mu.Unlock()

	if run != nil {
		run()
	}
}

// Open is sql.Open("sqlite", dsn) with every connection passing through the
// returned Gate.
func Open(dsn string) (*sql.DB, *Gate, error) {
	base, err := sql.Open("sqlite", "")
	if err != nil {
		return nil, nil, fmt.Errorf("sqlinterleave: find the driver: %w", err)
	}
	d := base.Driver()
	if err := base.Close(); err != nil {
		return nil, nil, fmt.Errorf("sqlinterleave: close the probe: %w", err)
	}
	g := &Gate{}

	return sql.OpenDB(&connector{driver: d, dsn: dsn, gate: g}), g, nil
}

type connector struct {
	driver driver.Driver
	dsn    string
	gate   *Gate
}

func (c *connector) Driver() driver.Driver { return c.driver }

func (c *connector) Connect(context.Context) (driver.Conn, error) {
	inner, err := c.driver.Open(c.dsn)
	if err != nil {
		return nil, fmt.Errorf("sqlinterleave: open: %w", err)
	}
	full, ok := inner.(sqliteConn)
	if !ok {
		return nil, errors.Join(errUnsupported, inner.Close())
	}

	return &conn{sqliteConn: full, gate: c.gate}, nil
}

var errUnsupported = errors.New("sqlinterleave: the driver lacks a context method")

type sqliteConn interface {
	driver.Conn
	driver.ConnBeginTx
	driver.ExecerContext
	driver.QueryerContext
}

type conn struct {
	sqliteConn
	gate *Gate
}

func (c *conn) BeginTx(ctx context.Context, opts driver.TxOptions) (driver.Tx, error) {
	c.gate.reach("begin", "")
	inner, err := c.sqliteConn.BeginTx(ctx, opts)
	if err != nil {
		return nil, fmt.Errorf("sqlinterleave: begin: %w", err)
	}

	return &tx{Tx: inner, gate: c.gate}, nil
}

func (c *conn) ExecContext(ctx context.Context, query string, args []driver.NamedValue) (driver.Result, error) {
	c.gate.reach("exec", query)

	return c.sqliteConn.ExecContext(ctx, query, args) //nolint:wrapcheck // the wrapper is transparent
}

func (c *conn) QueryContext(ctx context.Context, query string, args []driver.NamedValue) (driver.Rows, error) {
	c.gate.reach("query", query)

	return c.sqliteConn.QueryContext(ctx, query, args) //nolint:wrapcheck // the wrapper is transparent
}

type tx struct {
	driver.Tx
	gate *Gate
}

func (t *tx) Commit() error {
	if err := t.Tx.Commit(); err != nil {
		return fmt.Errorf("sqlinterleave: commit: %w", err)
	}
	t.gate.reach("committed", "")

	return nil
}
