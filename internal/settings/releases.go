package settings

import (
	"context"
	"database/sql"
	"fmt"
	"time"

	"github.com/alrayyes/forge-dashboard/internal/dashboard"
)

// The releases list keeps every published release, unlike the details cache,
// which drops the oldest rows. A removed release stays as a row so a slower
// backfill can't bring it back.
const releasesSchema = `
CREATE TABLE IF NOT EXISTS releases (
	forge          TEXT NOT NULL,
	repo_full_name TEXT NOT NULL,
	id             INTEGER NOT NULL,
	tag            TEXT NOT NULL,
	name           TEXT NOT NULL,
	url            TEXT NOT NULL,
	published_at   TIMESTAMP,
	prerelease     INTEGER NOT NULL,
	summary        TEXT NOT NULL,
	removed        INTEGER NOT NULL,
	PRIMARY KEY (forge, repo_full_name, id)
);
CREATE TABLE IF NOT EXISTS release_reads (
	forge          TEXT NOT NULL,
	repo_full_name TEXT NOT NULL,
	read_at        TIMESTAMP,
	failed         INTEGER NOT NULL,
	PRIMARY KEY (forge, repo_full_name)
);
`

// StartReleaseRead notes that a repository's releases are about to be read,
// so a delivery that arrives meanwhile is kept.
func (s *Store) StartReleaseRead(ctx context.Context, forge dashboard.Forge, repo string) error {
	_, err := s.db.ExecContext(ctx,
		`INSERT OR IGNORE INTO release_reads (forge, repo_full_name, read_at, failed) VALUES (?, ?, NULL, 0)`,
		string(forge), repo)
	if err != nil {
		return fmt.Errorf("start release read: %w", err)
	}

	return nil
}

// SaveReleaseRead stores what a read of a repository returned. A release a
// delivery already said something about is newer than the read, and stays. It
// does nothing when the read was dropped meanwhile, by a disconnect.
func (s *Store) SaveReleaseRead(ctx context.Context, forge dashboard.Forge, repo string, releases []dashboard.PublishedRelease, at time.Time) error {
	tx, err := s.db.BeginTx(ctx, nil)
	if err != nil {
		return fmt.Errorf("save release read: %w", err)
	}
	defer func() { _ = tx.Rollback() }()

	res, err := tx.ExecContext(ctx,
		`UPDATE release_reads SET read_at = ?, failed = 0 WHERE forge = ? AND repo_full_name = ?`,
		at.UTC(), string(forge), repo)
	if err != nil {
		return fmt.Errorf("save release read: %w", err)
	}
	n, err := res.RowsAffected()
	if err != nil {
		return fmt.Errorf("save release read: %w", err)
	}
	if n == 0 {
		return nil
	}
	for _, r := range releases {
		_, err := tx.ExecContext(ctx,
			`INSERT OR IGNORE INTO releases (forge, repo_full_name, id, tag, name, url, published_at, prerelease, summary, removed)
			VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 0)`,
			string(forge), repo, r.ID, r.Tag, r.Name, r.URL, r.PublishedAt.UTC(), r.Prerelease, r.Summary)
		if err != nil {
			return fmt.Errorf("save release: %w", err)
		}
	}
	if err := tx.Commit(); err != nil {
		return fmt.Errorf("save release read: %w", err)
	}

	return nil
}

// FailReleaseRead notes that a repository's releases couldn't be read. What
// was stored before stays.
func (s *Store) FailReleaseRead(ctx context.Context, forge dashboard.Forge, repo string) error {
	_, err := s.db.ExecContext(ctx,
		`UPDATE release_reads SET failed = 1 WHERE forge = ? AND repo_full_name = ?`, string(forge), repo)
	if err != nil {
		return fmt.Errorf("fail release read: %w", err)
	}

	return nil
}

// ApplyReleaseDelivery stores what a delivery said about one release, without
// a forge read. It keeps nothing for a repository that was never read: its
// first read brings the release.
func (s *Store) ApplyReleaseDelivery(ctx context.Context, r dashboard.PublishedRelease, removed bool, at time.Time) error {
	forge := string(r.Forge)
	var published any
	if !r.PublishedAt.IsZero() {
		published = r.PublishedAt.UTC()
	}
	_, err := s.db.ExecContext(ctx,
		`INSERT INTO releases (forge, repo_full_name, id, tag, name, url, published_at, prerelease, summary, removed)
		SELECT ?, ?, ?, ?, ?, ?, ?, ?, ?, ?
		WHERE EXISTS (SELECT 1 FROM release_reads WHERE forge = ? AND repo_full_name = ?)
		ON CONFLICT (forge, repo_full_name, id) DO UPDATE SET
			tag = excluded.tag, name = excluded.name, url = excluded.url, published_at = excluded.published_at,
			prerelease = excluded.prerelease, summary = excluded.summary, removed = excluded.removed`,
		forge, r.Repo, r.ID, r.Tag, r.Name, r.URL, published, r.Prerelease, r.Summary, removed, forge, r.Repo)
	if err != nil {
		return fmt.Errorf("apply release delivery: %w", err)
	}
	// The list of a read repository is now as recent as the delivery.
	_, err = s.db.ExecContext(ctx,
		`UPDATE release_reads SET read_at = ? WHERE forge = ? AND repo_full_name = ? AND read_at IS NOT NULL`,
		at.UTC(), forge, r.Repo)
	if err != nil {
		return fmt.Errorf("apply release delivery: %w", err)
	}

	return nil
}

// Releases returns every stored published release.
func (s *Store) Releases(ctx context.Context) ([]dashboard.PublishedRelease, error) {
	rows, err := s.db.QueryContext(ctx,
		`SELECT forge, repo_full_name, id, tag, name, url, published_at, prerelease, summary FROM releases WHERE removed = 0`)
	if err != nil {
		return nil, fmt.Errorf("list releases: %w", err)
	}
	defer func() { _ = rows.Close() }()

	var releases []dashboard.PublishedRelease
	for rows.Next() {
		var r dashboard.PublishedRelease
		var published sql.NullTime
		if err := rows.Scan(&r.Forge, &r.Repo, &r.ID, &r.Tag, &r.Name, &r.URL, &published, &r.Prerelease, &r.Summary); err != nil {
			return nil, fmt.Errorf("list releases: %w", err)
		}
		r.PublishedAt = published.Time.UTC()
		releases = append(releases, r)
	}
	if err := rows.Err(); err != nil {
		return nil, fmt.Errorf("list releases: %w", err)
	}

	return releases, nil
}

// ReleaseReads returns where the reading of each repository's releases stands.
func (s *Store) ReleaseReads(ctx context.Context) ([]dashboard.ReleaseRead, error) {
	rows, err := s.db.QueryContext(ctx, `SELECT forge, repo_full_name, read_at, failed FROM release_reads`)
	if err != nil {
		return nil, fmt.Errorf("list release reads: %w", err)
	}
	defer func() { _ = rows.Close() }()

	var reads []dashboard.ReleaseRead
	for rows.Next() {
		var r dashboard.ReleaseRead
		var readAt sql.NullTime
		if err := rows.Scan(&r.Forge, &r.Repo, &readAt, &r.Failed); err != nil {
			return nil, fmt.Errorf("list release reads: %w", err)
		}
		if readAt.Valid {
			r.ReadAt = readAt.Time.UTC()
		}
		reads = append(reads, r)
	}
	if err := rows.Err(); err != nil {
		return nil, fmt.Errorf("list release reads: %w", err)
	}

	return reads, nil
}
