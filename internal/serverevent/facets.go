package serverevent

import (
	"context"
	"database/sql"
	"fmt"
	"slices"
	"strings"
	"time"
)

// FacetCount is one choice of a filter and how many events it would keep.
type FacetCount struct {
	Value string
	Count int
}

// Facets is, for each filter, the choices that still match what the other
// filters have chosen, with how many events each keeps.
type Facets struct {
	// Severity counts each level exactly: "info", "warn" and "error".
	Severity []FacetCount
	// Subject counts each event subject.
	Subject []FacetCount
	// Initiator counts each initiator, InitiatorNone for an event with none.
	Initiator []FacetCount
	// Repo counts each repository, as stored.
	Repo []FacetCount
	// Window counts the events in the last "1h", "24h" and "7d".
	Window []FacetCount
}

var severityLevels = []string{"info", "warn", "error"}

// facetWindows are the ranges Facets counts, newest first by size.
var facetWindows = []struct {
	name string
	span time.Duration
}{{"1h", time.Hour}, {"24h", 24 * time.Hour}, {"7d", 7 * 24 * time.Hour}}

// Facets counts, for every filter, the events that match q with that filter's
// own choice left out, so the person can still switch within it. A value q
// already chooses comes back with 0 when the others rule it out.
func (s *Store) Facets(ctx context.Context, q Query) (Facets, error) {
	cutoff := s.now().Add(-s.limits.Retention).UnixMilli()
	var (
		f   Facets
		err error
	)

	own := q
	own.MinSeverity = SeverityInfo
	if f.Severity, err = s.groupCounts(ctx, own, cutoff, "severity"); err != nil {
		return f, err
	}
	f.Severity = namedSeverities(f.Severity)
	if q.MinSeverity > SeverityInfo {
		f.Severity = keepChosen(f.Severity, []string{severityLevels[min(int(q.MinSeverity), len(severityLevels)-1)]})
	}

	own = q
	own.Subjects = nil
	if f.Subject, err = s.groupCounts(ctx, own, cutoff, "subject"); err != nil {
		return f, err
	}
	f.Subject = keepChosen(f.Subject, q.Subjects)

	own = q
	own.Initiators = nil
	if f.Initiator, err = s.groupCounts(ctx, own, cutoff, "COALESCE("+attrOf("$.initiator")+", '"+InitiatorNone+"')"); err != nil {
		return f, err
	}
	f.Initiator = keepChosen(f.Initiator, q.Initiators)

	own = q
	own.Repo, own.Number, own.Branch = "", 0, ""
	if f.Repo, err = s.groupCounts(ctx, own, cutoff, attrOf("$.repo")+" COLLATE NOCASE"); err != nil {
		return f, err
	}
	if q.Repo != "" {
		f.Repo = keepChosen(f.Repo, []string{q.Repo})
	}

	own = q
	own.Since, own.Until = time.Time{}, time.Time{}
	f.Window, err = s.windowCounts(ctx, own, cutoff)

	return f, err
}

// groupCounts counts the events that match q by the SQL expression expr,
// most first. An event whose expr is NULL or empty is not counted.
func (s *Store) groupCounts(ctx context.Context, q Query, cutoff int64, expr string) ([]FacetCount, error) {
	where, args := q.where(cutoff)
	// expr and where are built in this package from fixed text; every value is bound.
	rows, err := s.db.QueryContext(ctx,
		"SELECT "+expr+" AS v, COUNT(*) FROM server_events WHERE "+where+ //nolint:gosec // see above
			" AND v IS NOT NULL AND v <> '' GROUP BY v ORDER BY COUNT(*) DESC, v", args...)
	if err != nil {
		return nil, fmt.Errorf("serverevent: facets: %w", err)
	}
	defer func() { _ = rows.Close() }()

	var out []FacetCount
	for rows.Next() {
		var (
			v any
			n int
		)
		if err := rows.Scan(&v, &n); err != nil {
			return nil, fmt.Errorf("serverevent: facets: %w", err)
		}
		out = append(out, FacetCount{Value: fmt.Sprint(v), Count: n})
	}

	if err := rows.Err(); err != nil {
		return nil, fmt.Errorf("serverevent: facets: %w", err)
	}

	return out, nil
}

// windowCounts counts the matches of q in each of the facet windows.
func (s *Store) windowCounts(ctx context.Context, q Query, cutoff int64) ([]FacetCount, error) {
	where, whereArgs := q.where(cutoff)
	now := s.now()
	// The window placeholders come first in the statement, so their arguments do too.
	var sums []string
	var args []any
	for _, w := range facetWindows {
		sums = append(sums, "COALESCE(SUM(at_ms >= ?), 0)")
		args = append(args, now.Add(-w.span).UnixMilli())
	}
	args = append(args, whereArgs...)
	var n [3]sql.NullInt64
	err := s.db.QueryRowContext(ctx, "SELECT "+strings.Join(sums, ", ")+" FROM server_events WHERE "+where, args...).
		Scan(&n[0], &n[1], &n[2])
	if err != nil {
		return nil, fmt.Errorf("serverevent: facets: %w", err)
	}
	out := make([]FacetCount, 0, len(facetWindows))
	for i, w := range facetWindows {
		out = append(out, FacetCount{Value: w.name, Count: int(n[i].Int64)})
	}

	return out, nil
}

// namedSeverities turns the stored levels into their names.
func namedSeverities(in []FacetCount) []FacetCount {
	out := make([]FacetCount, 0, len(in))
	for _, c := range in {
		var level int
		_, _ = fmt.Sscan(c.Value, &level)
		out = append(out, FacetCount{Value: severityLevels[min(max(level, 0), len(severityLevels)-1)], Count: c.Count})
	}

	return out
}

// keepChosen adds each chosen value the counts lack, with 0, so a choice the
// other filters rule out stays visible instead of vanishing.
func keepChosen(counts []FacetCount, chosen []string) []FacetCount {
	for _, v := range chosen {
		if !slices.ContainsFunc(counts, func(c FacetCount) bool { return strings.EqualFold(c.Value, v) }) {
			counts = append(counts, FacetCount{Value: v})
		}
	}

	return counts
}
