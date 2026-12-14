// Package dbdsn builds the DSN the app opens its SQLite file with, so
// production and the tests' databases wait out a busy lock the same way.
package dbdsn

// options are the connection options every database of this app is opened
// with: wait up to thirty seconds for a lock instead of failing at once with
// SQLITE_BUSY, journal in WAL mode so readers do not block the writer, and
// take the write lock when a transaction begins. A deferred transaction that
// reads first and then writes gets SQLITE_BUSY at once, whatever the timeout.
// A transaction begun with sql.TxOptions{ReadOnly: true} stays deferred.
const options = "?_busy_timeout=30000&_journal_mode=WAL&_txlock=immediate"

// For returns the DSN that opens the SQLite file at path.
func For(path string) string {
	return path + options
}
