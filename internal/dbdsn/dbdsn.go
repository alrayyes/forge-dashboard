// Package dbdsn builds the DSN the app opens its SQLite file with, and sizes the
// connection pool, so production and the tests' databases behave the same way.
package dbdsn

import (
	"database/sql"
	"time"
)

// options are the connection options every database of this app is opened
// with: wait up to thirty seconds for a lock instead of failing at once with
// SQLITE_BUSY, journal in WAL mode so readers do not block the writer, and
// take the write lock when a transaction begins. A deferred transaction that
// reads first and then writes gets SQLITE_BUSY at once, whatever the timeout.
// A transaction begun with sql.TxOptions{ReadOnly: true} stays deferred.
//
// The last three pragmas bound the memory SQLite takes. modernc.org/sqlite
// allocates outside the Go heap, so GOMEMLIMIT does not see it:
//   - cache_size(-2048) keeps the page cache at 2 MiB per connection (a
//     negative value is KiB, a positive one is pages).
//   - mmap_size(0) turns memory-mapped reads off, so the file's size never
//     counts against the resident set. It is SQLite's own default, set here on
//     purpose: a build of the library with a non-zero default would otherwise
//     map the file, and a test reads the value back to catch that.
//   - journal_size_limit(67108864) truncates the WAL file to 64 MiB after a
//     checkpoint instead of leaving it as large as its busiest moment.
const options = "?_busy_timeout=30000&_journal_mode=WAL&_txlock=immediate" +
	"&_pragma=cache_size(-2048)&_pragma=mmap_size(0)&_pragma=journal_size_limit(67108864)"

const (
	// MaxOpenConns caps the connections the pool opens, and so the page
	// caches. Four, not one: with WAL and immediate transactions a writer holds
	// its connection for the whole transaction, and code that runs a second
	// query on the pool from inside it needs a second connection. One would
	// wait on itself until the busy timeout; four leaves room for that nesting
	// and for readers, which WAL lets run beside the writer.
	MaxOpenConns = 4
	// MaxIdleConns is how many connections stay open while nothing uses them. It
	// differs from database/sql's default of 2 so the setting is visible and tested.
	MaxIdleConns = 1
	// ConnMaxIdleTime closes an idle connection, and frees its cache, after
	// this long.
	ConnMaxIdleTime = 5 * time.Minute
)

// For returns the DSN that opens the SQLite file at path.
func For(path string) string {
	return path + options
}

// Configure caps db's pool at MaxOpenConns and lets idle connections expire.
func Configure(db *sql.DB) {
	configure(db, ConnMaxIdleTime)
}

func configure(db *sql.DB, idleTime time.Duration) {
	db.SetMaxOpenConns(MaxOpenConns)
	db.SetMaxIdleConns(MaxIdleConns)
	db.SetConnMaxIdleTime(idleTime)
}
