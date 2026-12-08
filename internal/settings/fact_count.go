package settings

import (
	"context"
	"encoding/json"
	"fmt"
	"log/slog"

	"github.com/alrayyes/forge-dashboard/internal/dashboard"
)

// factCountsTable is not one of cacheTables: no forge can answer it again, so
// a cache schema bump must not drop it.
const factCountsTable = `
	CREATE TABLE IF NOT EXISTS webhook_fact_counts (
		forge TEXT NOT NULL,
		credential TEXT NOT NULL,
		kind TEXT NOT NULL,
		rule INTEGER NOT NULL,
		agreed INTEGER NOT NULL,
		differed INTEGER NOT NULL,
		fields_json TEXT NOT NULL,
		since TIMESTAMP NOT NULL,
		PRIMARY KEY (forge, credential, kind)
	);
`

// SaveFactCount stores the comparisons of one kind of fact, replacing the
// earlier count of it.
func (s *Store) SaveFactCount(ctx context.Context, forge dashboard.Forge, credential string, c dashboard.FactCount) error {
	fields, err := json.Marshal(c.Fields)
	if err != nil {
		return fmt.Errorf("settings: encode differed fields: %w", err)
	}
	_, err = s.db.ExecContext(ctx,
		`INSERT INTO webhook_fact_counts (forge, credential, kind, rule, agreed, differed, fields_json, since)
		 VALUES (?, ?, ?, ?, ?, ?, ?, ?)
		 ON CONFLICT (forge, credential, kind) DO UPDATE SET
		 rule = excluded.rule, agreed = excluded.agreed, differed = excluded.differed,
		 fields_json = excluded.fields_json, since = excluded.since`,
		string(forge), credential, string(c.Kind), c.Rule, c.Agreed, c.Differed, string(fields), c.Since.UTC())
	if err != nil {
		return fmt.Errorf("settings: save fact count: %w", err)
	}

	return nil
}

// LoadFactCounts returns every count stored for forge under credential. Field
// names that can't be read are logged and left out; the counts, which trust
// rests on, still load.
func (s *Store) LoadFactCounts(ctx context.Context, forge dashboard.Forge, credential string) ([]dashboard.FactCount, error) {
	rows, err := s.db.QueryContext(ctx,
		`SELECT kind, rule, agreed, differed, fields_json, since FROM webhook_fact_counts
		 WHERE forge = ? AND credential = ? ORDER BY kind`,
		string(forge), credential)
	if err != nil {
		return nil, fmt.Errorf("settings: load fact counts: %w", err)
	}
	defer func() { _ = rows.Close() }()

	var out []dashboard.FactCount
	for rows.Next() {
		var c dashboard.FactCount
		var kind, fields string
		if err := rows.Scan(&kind, &c.Rule, &c.Agreed, &c.Differed, &fields, &c.Since); err != nil {
			return nil, fmt.Errorf("settings: scan fact counts: %w", err)
		}
		c.Kind, c.Since = dashboard.FactKind(kind), c.Since.UTC()
		if err := json.Unmarshal([]byte(fields), &c.Fields); err != nil {
			slog.Warn("stored differed fields unreadable", "forge", forge, "kind", kind, "error", err)
		}
		out = append(out, c)
	}
	if err := rows.Err(); err != nil {
		return nil, fmt.Errorf("settings: load fact counts: %w", err)
	}

	return out, nil
}
