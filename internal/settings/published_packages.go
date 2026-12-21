package settings

import (
	"context"
	"fmt"
	"time"

	"github.com/alrayyes/forge-dashboard/internal/dashboard"
)

// PackageVersionsKept is how many versions of one package the store keeps.
// A row shows the pill for its latest release only, so older versions have no
// reader and would only pile up.
const PackageVersionsKept = 20

// publishedPackagesSchema is the table RecordPublishedPackage writes: what a
// package delivery says about a version, and nothing else of the delivery.
const publishedPackagesSchema = `
	CREATE TABLE IF NOT EXISTS published_packages (
		forge TEXT NOT NULL,
		repo_full_name TEXT NOT NULL,
		type TEXT NOT NULL,
		name TEXT NOT NULL,
		version TEXT NOT NULL,
		url TEXT NOT NULL,
		at TIMESTAMP NOT NULL,
		PRIMARY KEY (forge, repo_full_name, type, name, version)
	);
`

// RecordPublishedPackage stores p. A version stored already is overwritten, so
// a delivery sent twice, or a package updated, keeps one line. Versions of the
// same package beyond PackageVersionsKept are dropped, oldest first.
func (s *Store) RecordPublishedPackage(ctx context.Context, p dashboard.PublishedPackage) error {
	_, err := s.db.ExecContext(ctx, `
		INSERT INTO published_packages (forge, repo_full_name, type, name, version, url, at)
		VALUES (?, ?, ?, ?, ?, ?, ?)
		ON CONFLICT (forge, repo_full_name, type, name, version) DO UPDATE SET url = excluded.url, at = excluded.at`,
		string(p.Forge), p.Repo, p.Type, p.Name, p.Version, p.URL, p.At.UTC())
	if err != nil {
		return fmt.Errorf("settings: record published package: %w", err)
	}
	_, err = s.db.ExecContext(ctx, `
		DELETE FROM published_packages
		WHERE forge = ? AND repo_full_name = ? AND type = ? AND name = ?
		AND version NOT IN (
			SELECT version FROM published_packages
			WHERE forge = ? AND repo_full_name = ? AND type = ? AND name = ?
			ORDER BY at DESC, version DESC LIMIT ?)`,
		string(p.Forge), p.Repo, p.Type, p.Name, string(p.Forge), p.Repo, p.Type, p.Name, PackageVersionsKept)
	if err != nil {
		return fmt.Errorf("settings: prune published packages: %w", err)
	}

	return nil
}

// RemovePublishedPackage drops the version p names, as a forge says it was
// deleted. A version never stored is not an error.
func (s *Store) RemovePublishedPackage(ctx context.Context, p dashboard.PublishedPackage) error {
	_, err := s.db.ExecContext(ctx, `
		DELETE FROM published_packages
		WHERE forge = ? AND repo_full_name = ? AND type = ? AND name = ? AND version = ?`,
		string(p.Forge), p.Repo, p.Type, p.Name, p.Version)
	if err != nil {
		return fmt.Errorf("settings: remove published package: %w", err)
	}

	return nil
}

// PublishedPackages lists every stored version, newest first. It is empty,
// never nil, when there are none.
func (s *Store) PublishedPackages(ctx context.Context) ([]dashboard.PublishedPackage, error) {
	rows, err := s.db.QueryContext(ctx, `
		SELECT forge, repo_full_name, type, name, version, url, at
		FROM published_packages ORDER BY at DESC, repo_full_name, type, name, version DESC`)
	if err != nil {
		return nil, fmt.Errorf("settings: list published packages: %w", err)
	}
	defer func() { _ = rows.Close() }()

	out := []dashboard.PublishedPackage{}
	for rows.Next() {
		var p dashboard.PublishedPackage
		var forge string
		var at time.Time
		if err := rows.Scan(&forge, &p.Repo, &p.Type, &p.Name, &p.Version, &p.URL, &at); err != nil {
			return nil, fmt.Errorf("settings: scan published package: %w", err)
		}
		p.Forge, p.At = dashboard.Forge(forge), at
		out = append(out, p)
	}
	if err := rows.Err(); err != nil {
		return nil, fmt.Errorf("settings: list published packages: %w", err)
	}

	return out, nil
}
