package settings

import "context"

// keepListedAt adds the column saying when a forge last listed a repository's
// releases or milestones, to a database made before it. Such a list is read
// again, once.
func (s *Store) keepListedAt(ctx context.Context) error {
	if err := s.addColumn(ctx, "release_reads", "listed_at", "release listing times",
		`ALTER TABLE release_reads ADD COLUMN listed_at TIMESTAMP`); err != nil {
		return err
	}

	return s.addColumn(ctx, "milestone_reads", "listed_at", "milestone listing times",
		`ALTER TABLE milestone_reads ADD COLUMN listed_at TIMESTAMP`)
}
