package serverevent

import (
	"context"
	"database/sql"
	"encoding/json"
	"fmt"
	"log/slog"
	"slices"
	"strconv"
	"sync"
	"time"
)

const (
	// pruneEvery is the longest a store goes between prunes while events arrive.
	pruneEvery = time.Minute
	// pruneAfter is how many inserts bring a prune on early.
	pruneAfter = 300
)

const schema = `
	CREATE TABLE IF NOT EXISTS server_events (
		id INTEGER PRIMARY KEY AUTOINCREMENT,
		at_ms INTEGER NOT NULL,
		type TEXT NOT NULL,
		severity INTEGER NOT NULL,
		subject TEXT NOT NULL,
		method TEXT NOT NULL,
		status INTEGER NOT NULL,
		duration_ms INTEGER NOT NULL,
		code TEXT NOT NULL,
		actor TEXT NOT NULL,
		attrs TEXT NOT NULL DEFAULT ''
	);
	CREATE INDEX IF NOT EXISTS server_events_at ON server_events (at_ms);
`

// Store keeps events in SQLite, bounded by its Limits.
type Store struct {
	db     *sql.DB
	limits Limits
	now    func() time.Time

	mu         sync.Mutex
	lastPrune  time.Time
	sincePrune int
}

// NewStore returns a store over db. now is the clock; nil means time.Now.
func NewStore(db *sql.DB, limits Limits, now func() time.Time) (*Store, error) {
	if err := limits.Validate(); err != nil {
		return nil, err
	}
	if now == nil {
		now = time.Now
	}

	return &Store{db: db, limits: limits, now: now}, nil
}

// Init creates the table if it isn't there. Safe to call on every start.
func (s *Store) Init(ctx context.Context) error {
	if _, err := s.db.ExecContext(ctx, schema); err != nil {
		return fmt.Errorf("serverevent: create schema: %w", err)
	}

	return s.addAttrsColumn(ctx)
}

// addAttrsColumn upgrades a table an earlier version created, which has no
// attrs column. The default keeps its rows readable.
func (s *Store) addAttrsColumn(ctx context.Context) error {
	var n int
	if err := s.db.QueryRowContext(ctx,
		`SELECT COUNT(*) FROM pragma_table_info('server_events') WHERE name = 'attrs'`).Scan(&n); err != nil {
		return fmt.Errorf("serverevent: check schema: %w", err)
	}
	if n > 0 {
		return nil
	}
	if _, err := s.db.ExecContext(ctx, `ALTER TABLE server_events ADD COLUMN attrs TEXT NOT NULL DEFAULT ''`); err != nil {
		return fmt.Errorf("serverevent: add attrs column: %w", err)
	}

	return nil
}

// Record stores e, then prunes if a minute has passed or enough events have
// arrived since the last prune. A failed prune is logged, not returned: the
// event is stored, and the next prune tries again.
func (s *Store) Record(ctx context.Context, e Event) error {
	if !e.Type.valid() {
		return fmt.Errorf("%w: %q", ErrType, clip(string(e.Type)))
	}
	if e.At.IsZero() {
		e.At = s.now()
	}
	attrs, err := encodeAttrs(e.Attrs)
	if err != nil {
		return err
	}
	_, err = s.db.ExecContext(ctx, `
		INSERT INTO server_events (at_ms, type, severity, subject, method, status, duration_ms, code, actor, attrs)
		VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
		e.At.UnixMilli(), string(e.Type), int(e.Severity), clip(e.Subject), clip(e.Method),
		e.Status, e.DurationMS, clip(e.Code), clip(e.Actor), attrs)
	if err != nil {
		return fmt.Errorf("serverevent: record: %w", err)
	}

	if s.pruneDue() {
		// Detached, so a request cancelled right after its insert doesn't
		// fail the prune and cost the store a minute.
		if err := s.Prune(context.WithoutCancel(ctx)); err != nil {
			slog.Warn("server events: prune failed", "error", err)
			s.pruneFailed()
		}
	}

	return nil
}

func (s *Store) pruneDue() bool {
	s.mu.Lock()
	defer s.mu.Unlock()

	s.sincePrune++
	if s.lastPrune.IsZero() || s.now().Sub(s.lastPrune) >= pruneEvery || s.sincePrune >= pruneAfter {
		s.lastPrune = s.now()
		s.sincePrune = 0

		return true
	}

	return false
}

// pruneFailed makes the next Record try again instead of waiting a minute.
func (s *Store) pruneFailed() {
	s.mu.Lock()
	defer s.mu.Unlock()

	s.lastPrune = time.Time{}
}

// Prune drops everything past the retention window first, then the oldest rows
// past the row limit, in one transaction.
func (s *Store) Prune(ctx context.Context) error {
	tx, err := s.db.BeginTx(ctx, nil)
	if err != nil {
		return fmt.Errorf("serverevent: prune: begin: %w", err)
	}
	defer func() { _ = tx.Rollback() }()

	cutoff := s.now().Add(-s.limits.Retention).UnixMilli()
	if _, err := tx.ExecContext(ctx, `DELETE FROM server_events WHERE at_ms < ?`, cutoff); err != nil {
		return fmt.Errorf("serverevent: prune: age: %w", err)
	}

	if _, err := tx.ExecContext(ctx, `
		DELETE FROM server_events WHERE id NOT IN (
			SELECT id FROM server_events ORDER BY at_ms DESC, id DESC LIMIT ?
		)`, s.limits.MaxRows); err != nil {
		return fmt.Errorf("serverevent: prune: count: %w", err)
	}

	if err := tx.Commit(); err != nil {
		return fmt.Errorf("serverevent: prune: commit: %w", err)
	}

	return nil
}

// InitiatorNone is the Query.Initiators value for an event with no initiator.
const InitiatorNone = "none"

// InitiatorValues is every value a Query's Initiators accepts: the initiators
// forge writes and automations record, then InitiatorNone. The API's checks,
// the MCP text and the spec's enum all follow it.
func InitiatorValues() []string {
	return []string{"user", "auto_merge", "auto_update_branch", "queued_action", "merge_stack", InitiatorNone}
}

// Query narrows a read. The zero value reads the newest window.
type Query struct {
	// Since and Until bound the time range; zero means open.
	Since, Until time.Time
	// Type keeps one kind of event; empty keeps all.
	Type Type
	// MinSeverity keeps events at or above it.
	MinSeverity Severity
	// Subjects keeps events about any of them; empty keeps all.
	Subjects []string
	// Repo keeps events whose repo attribute is this "owner/repo", whole and
	// whatever its ASCII case, on any forge; empty keeps all.
	Repo string
	// Number keeps, of Repo's events, those naming this pull request or issue;
	// 0 keeps all.
	Number int
	// Branch keeps, of Repo's events, those naming this branch, exactly as
	// written; empty keeps all.
	Branch string
	// Initiators keeps events whose initiator attribute is any of them;
	// InitiatorNone matches an event with none. Empty keeps all.
	Initiators []string
	// Before keeps events older than this position, to page back from it.
	Before *Cursor
	// Limit is how many to return, at most the store's MaxRead.
	Limit int
}

// Cursor is an event's position in time order. The id tells apart events that
// share a millisecond.
type Cursor struct {
	At time.Time
	ID int64
}

// Cursor is where e stands, for a read of what came before it.
func (e Event) Cursor() Cursor { return Cursor{At: e.At, ID: e.ID} }

// Page is what a read returns.
type Page struct {
	// Events are in time order, newest last.
	Events []Event
	// Cut says the answer is not the whole of what was asked for: more matched
	// than were returned, or the range reaches back past the oldest kept event.
	Cut bool
	// More says older events match and are still kept.
	More bool
	// Earliest is the oldest event the store still holds; zero when empty.
	Earliest time.Time
}

// Read returns the newest events that match q, within the store's read limit.
func (s *Store) Read(ctx context.Context, q Query) (Page, error) {
	limit := s.limits.MaxRead
	if q.Limit > 0 && q.Limit < limit {
		limit = q.Limit
	}

	cutoff := s.now().Add(-s.limits.Retention).UnixMilli()
	query, args := q.sql(limit, cutoff)

	rows, err := s.db.QueryContext(ctx, query, args...)
	if err != nil {
		return Page{}, fmt.Errorf("serverevent: read: %w", err)
	}
	defer func() { _ = rows.Close() }()

	newestFirst, err := scanEvents(rows)
	if err != nil {
		return Page{}, err
	}

	page := Page{}
	if len(newestFirst) > limit {
		page.Cut, page.More = true, true
		newestFirst = newestFirst[:limit]
	}
	for _, e := range slices.Backward(newestFirst) {
		page.Events = append(page.Events, e)
	}

	earliest, err := s.earliest(ctx, cutoff)
	if err != nil {
		return Page{}, err
	}
	page.Earliest = earliest
	// Cut also means "the range starts before the oldest kept event", so a
	// young store says so too: the reader can't tell pruned from never there.
	if !q.Since.IsZero() && !earliest.IsZero() && q.Since.Before(earliest) {
		page.Cut = true
	}

	return page, nil
}

// earliest is the oldest event still inside retention, whatever the filters.
func (s *Store) earliest(ctx context.Context, cutoff int64) (time.Time, error) {
	var ms sql.NullInt64
	if err := s.db.QueryRowContext(ctx, `SELECT MIN(at_ms) FROM server_events WHERE at_ms >= ?`, cutoff).Scan(&ms); err != nil {
		return time.Time{}, fmt.Errorf("serverevent: earliest: %w", err)
	}
	if !ms.Valid {
		return time.Time{}, nil
	}

	return time.UnixMilli(ms.Int64).UTC(), nil
}

// sql is the select for q, newest first, asking for one row past limit so the
// caller can tell whether more matched.
func (q Query) sql(limit int, cutoff int64) (string, []any) {
	where, args := q.where(cutoff)
	query := `SELECT id, at_ms, type, severity, subject, method, status, duration_ms, code, actor, attrs
		FROM server_events WHERE ` + where
	if q.Before != nil {
		query += " AND (at_ms, id) < (?, ?)"
		args = append(args, q.Before.At.UnixMilli(), q.Before.ID)
	}

	return query + " ORDER BY at_ms DESC, id DESC LIMIT ?", append(args, limit+1)
}

// where is the condition every filter of q adds, without its paging position,
// so a count and a read agree on what matches.
func (q Query) where(cutoff int64) (string, []any) {
	query := "severity >= ? AND at_ms >= ?"
	args := []any{int(q.MinSeverity), cutoff}
	if !q.Since.IsZero() {
		query += " AND at_ms >= ?"
		args = append(args, q.Since.UnixMilli())
	}
	if !q.Until.IsZero() {
		query += " AND at_ms <= ?"
		args = append(args, q.Until.UnixMilli())
	}
	if q.Type != "" {
		query += " AND type = ?"
		args = append(args, string(q.Type))
	}
	if len(q.Subjects) > 0 {
		// One argument however many subjects there are.
		subjects, _ := json.Marshal(q.Subjects)
		query += " AND subject IN (SELECT value FROM json_each(?))"
		args = append(args, string(subjects))
	}
	if q.Repo != "" {
		// No index: the scan is in time order and bounded by the row limit.
		// attrs is '' on an event without any, which json_extract refuses.
		query += " AND " + attrOf("$.repo") + " = ? COLLATE NOCASE"
		args = append(args, q.Repo)
		if q.Number > 0 {
			query += " AND " + attrOf("$.number") + " = ?"
			args = append(args, strconv.Itoa(q.Number))
		}
		if q.Branch != "" {
			query += " AND " + attrOf("$.branch") + " = ?"
			args = append(args, q.Branch)
		}
	}
	if len(q.Initiators) > 0 {
		// No index, like repo: the scan is in time order and bounded by the row limit.
		initiators, _ := json.Marshal(q.Initiators)
		query += " AND (" + attrOf("$.initiator") + " IN (SELECT value FROM json_each(?))"
		args = append(args, string(initiators))
		if slices.Contains(q.Initiators, InitiatorNone) {
			query += " OR " + attrOf("$.initiator") + " IS NULL"
		}
		query += ")"
	}

	return query, args
}

// attrOf is the SQL for one attribute of a row. path is a constant.
func attrOf(path string) string {
	return "(CASE WHEN attrs <> '' THEN json_extract(attrs, '" + path + "') END)"
}

func scanEvents(rows *sql.Rows) ([]Event, error) {
	var out []Event
	for rows.Next() {
		var (
			e        Event
			atMS     int64
			typ      string
			severity int
			attrs    string
		)
		if err := rows.Scan(&e.ID, &atMS, &typ, &severity, &e.Subject, &e.Method, &e.Status, &e.DurationMS, &e.Code, &e.Actor, &attrs); err != nil {
			return nil, fmt.Errorf("serverevent: read: %w", err)
		}
		e.Attrs = decodeAttrs(attrs)
		e.At, e.Type, e.Severity = time.UnixMilli(atMS).UTC(), Type(typ), Severity(severity)
		out = append(out, e)
	}
	if err := rows.Err(); err != nil {
		return nil, fmt.Errorf("serverevent: read: %w", err)
	}

	return out, nil
}

// encodeAttrs is the stored form of an event's attributes: empty for none, else
// JSON of the clipped map.
func encodeAttrs(attrs map[string]string) (string, error) {
	clipped := clipAttrs(attrs)
	if clipped == nil {
		return "", nil
	}
	b, err := json.Marshal(clipped)
	if err != nil {
		return "", fmt.Errorf("serverevent: encode attributes: %w", err)
	}

	return string(b), nil
}

// decodeAttrs reads what encodeAttrs wrote. A value it can't read is no
// attributes, since the rest of the event is still true.
func decodeAttrs(stored string) map[string]string {
	if stored == "" {
		return nil
	}
	var attrs map[string]string
	if err := json.Unmarshal([]byte(stored), &attrs); err != nil {
		return nil
	}

	return attrs
}
