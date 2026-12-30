package settings

import (
	"context"
	"database/sql"
	"errors"
	"fmt"
	"time"

	"github.com/alrayyes/forge-dashboard/internal/dashboard"
)

// The milestones list keeps every milestone of every read repository, open and
// closed. A deleted milestone stays as a removed row so a slower read can't
// bring it back. milestone_delivered names what deliveries said something
// about since a repository's last read began, and stale on milestone_reads that
// something happened since then which only another read can follow.
const milestonesSchema = `
CREATE TABLE IF NOT EXISTS milestones (
	forge          TEXT NOT NULL,
	repo_full_name TEXT NOT NULL,
	number         INTEGER NOT NULL,
	title          TEXT NOT NULL,
	description    TEXT NOT NULL,
	state          TEXT NOT NULL,
	due_on         TEXT NOT NULL,
	open_count     INTEGER NOT NULL,
	closed_count   INTEGER NOT NULL,
	url            TEXT NOT NULL,
	updated_at     TIMESTAMP,
	removed        INTEGER NOT NULL,
	PRIMARY KEY (forge, repo_full_name, number)
);
CREATE TABLE IF NOT EXISTS milestone_reads (
	forge          TEXT NOT NULL,
	repo_full_name TEXT NOT NULL,
	read_at        TIMESTAMP,
	listed_at      TIMESTAMP,
	failed         INTEGER NOT NULL,
	stale          INTEGER NOT NULL,
	PRIMARY KEY (forge, repo_full_name)
);
CREATE TABLE IF NOT EXISTS milestone_delivered (
	forge          TEXT NOT NULL,
	repo_full_name TEXT NOT NULL,
	number         INTEGER NOT NULL,
	PRIMARY KEY (forge, repo_full_name, number)
);
`

// StartMilestoneRead notes that a repository's milestones are about to be
// read, so a delivery that arrives meanwhile is kept, and that this read
// answers whatever made the list stale before it.
func (s *Store) StartMilestoneRead(ctx context.Context, forge dashboard.Forge, repo string) error {
	tx, err := s.db.BeginTx(ctx, nil)
	if err != nil {
		return fmt.Errorf("start milestone read: %w", err)
	}
	defer func() { _ = tx.Rollback() }()

	_, err = tx.ExecContext(ctx,
		`DELETE FROM milestone_delivered WHERE forge = ? AND repo_full_name = ?`, string(forge), repo)
	if err != nil {
		return fmt.Errorf("start milestone read: %w", err)
	}
	_, err = tx.ExecContext(ctx,
		`INSERT OR IGNORE INTO milestone_reads (forge, repo_full_name, read_at, failed, stale) VALUES (?, ?, NULL, 0, 0)`,
		string(forge), repo)
	if err != nil {
		return fmt.Errorf("start milestone read: %w", err)
	}
	_, err = tx.ExecContext(ctx,
		`UPDATE milestone_reads SET stale = 0 WHERE forge = ? AND repo_full_name = ?`, string(forge), repo)
	if err != nil {
		return fmt.Errorf("start milestone read: %w", err)
	}
	if err := tx.Commit(); err != nil {
		return fmt.Errorf("start milestone read: %w", err)
	}

	return nil
}

// SaveMilestoneRead replaces what is stored for a repository with what a read
// of it returned. A milestone a delivery said something about since the read
// began is newer than the read, and stays as the delivery left it. It does
// nothing when the read was dropped meanwhile, by a disconnect.
func (s *Store) SaveMilestoneRead(ctx context.Context, forge dashboard.Forge, repo string, milestones []dashboard.RepoMilestone, at time.Time) error {
	tx, err := s.db.BeginTx(ctx, nil)
	if err != nil {
		return fmt.Errorf("save milestone read: %w", err)
	}
	defer func() { _ = tx.Rollback() }()

	res, err := tx.ExecContext(ctx,
		`UPDATE milestone_reads SET read_at = ?, listed_at = ?, failed = 0 WHERE forge = ? AND repo_full_name = ?`,
		at.UTC(), at.UTC(), string(forge), repo)
	if err != nil {
		return fmt.Errorf("save milestone read: %w", err)
	}
	n, err := res.RowsAffected()
	if err != nil {
		return fmt.Errorf("save milestone read: %w", err)
	}
	if n == 0 {
		return nil
	}
	_, err = tx.ExecContext(ctx,
		`DELETE FROM milestones WHERE forge = ? AND repo_full_name = ? AND number NOT IN
			(SELECT number FROM milestone_delivered WHERE forge = ? AND repo_full_name = ?)`,
		string(forge), repo, string(forge), repo)
	if err != nil {
		return fmt.Errorf("save milestone read: %w", err)
	}
	for _, m := range milestones {
		_, err := tx.ExecContext(ctx,
			`INSERT OR IGNORE INTO milestones
				(forge, repo_full_name, number, title, description, state, due_on, open_count, closed_count, url, updated_at, removed)
			VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0)`,
			string(forge), repo, m.Number, m.Title, m.Description, string(m.State), m.DueOn, m.OpenCount, m.ClosedCount,
			m.URL, m.UpdatedAt.UTC())
		if err != nil {
			return fmt.Errorf("save milestone: %w", err)
		}
	}
	if err := tx.Commit(); err != nil {
		return fmt.Errorf("save milestone read: %w", err)
	}

	return nil
}

// FailMilestoneRead notes that a repository's milestones couldn't be read.
// What was stored before stays, and the repository is read again.
func (s *Store) FailMilestoneRead(ctx context.Context, forge dashboard.Forge, repo string) error {
	_, err := s.db.ExecContext(ctx,
		`UPDATE milestone_reads SET failed = 1, stale = 1 WHERE forge = ? AND repo_full_name = ?`, string(forge), repo)
	if err != nil {
		return fmt.Errorf("fail milestone read: %w", err)
	}

	return nil
}

// MarkMilestonesStale notes that something happened to a read repository that
// its milestone counts can't have followed, such as an issue closing, so the
// next pass reads it again. A repository never read has nothing to mark.
func (s *Store) MarkMilestonesStale(ctx context.Context, forge dashboard.Forge, repo string) error {
	_, err := s.db.ExecContext(ctx,
		`UPDATE milestone_reads SET stale = 1 WHERE forge = ? AND repo_full_name = ?`, string(forge), repo)
	if err != nil {
		return fmt.Errorf("mark milestones stale: %w", err)
	}

	return nil
}

// ApplyMilestoneDelivery stores what a delivery said about one milestone,
// without a forge read. It keeps nothing for a repository that was never read:
// its first read brings the milestone. A delivery's issue counts can include
// pull requests, so an edit keeps the stored ones and a new milestone starts at
// none and marks the repository to be read for its real counts. It is one
// transaction, so a read being saved can't come between the milestone and the
// mark that protects it.
func (s *Store) ApplyMilestoneDelivery(ctx context.Context, m dashboard.RepoMilestone, removed bool, at time.Time) error {
	forge := string(m.Forge)
	tx, err := s.db.BeginTx(ctx, nil)
	if err != nil {
		return fmt.Errorf("apply milestone delivery: %w", err)
	}
	defer func() { _ = tx.Rollback() }()

	var read int
	err = tx.QueryRowContext(ctx,
		`SELECT COUNT(*) FROM milestone_reads WHERE forge = ? AND repo_full_name = ?`, forge, m.Repo).Scan(&read)
	if err != nil {
		return fmt.Errorf("apply milestone delivery: %w", err)
	}
	if read == 0 {
		return nil
	}
	var known int
	err = tx.QueryRowContext(ctx,
		`SELECT COUNT(*) FROM milestones WHERE forge = ? AND repo_full_name = ? AND number = ? AND removed = 0`,
		forge, m.Repo, m.Number).Scan(&known)
	if err != nil {
		return fmt.Errorf("apply milestone delivery: %w", err)
	}
	var updated any
	if !m.UpdatedAt.IsZero() {
		updated = m.UpdatedAt.UTC()
	}
	_, err = tx.ExecContext(ctx,
		`INSERT INTO milestones
			(forge, repo_full_name, number, title, description, state, due_on, open_count, closed_count, url, updated_at, removed)
		VALUES (?, ?, ?, ?, ?, ?, ?, 0, 0, ?, ?, ?)
		ON CONFLICT (forge, repo_full_name, number) DO UPDATE SET
			title = excluded.title, description = excluded.description, state = excluded.state,
			due_on = excluded.due_on, url = excluded.url, updated_at = excluded.updated_at,
			removed = excluded.removed`,
		forge, m.Repo, m.Number, m.Title, m.Description, string(m.State), m.DueOn, m.URL, updated, removed)
	if err != nil {
		return fmt.Errorf("apply milestone delivery: %w", err)
	}
	_, err = tx.ExecContext(ctx,
		`INSERT OR IGNORE INTO milestone_delivered (forge, repo_full_name, number) VALUES (?, ?, ?)`,
		forge, m.Repo, m.Number)
	if err != nil {
		return fmt.Errorf("apply milestone delivery: %w", err)
	}
	// The list of a read repository is now as recent as the delivery.
	_, err = tx.ExecContext(ctx,
		`UPDATE milestone_reads SET read_at = ?, stale = CASE WHEN ? THEN 1 ELSE stale END
		WHERE forge = ? AND repo_full_name = ? AND read_at IS NOT NULL`,
		at.UTC(), known == 0 && !removed, forge, m.Repo)
	if err != nil {
		return fmt.Errorf("apply milestone delivery: %w", err)
	}
	if err := tx.Commit(); err != nil {
		return fmt.Errorf("apply milestone delivery: %w", err)
	}

	return nil
}

// MilestoneRepoName is the casing a repository's milestones are stored under.
// Forges ignore casing in a name, so a caller may use another one. A repository
// never read keeps the name given.
func (s *Store) MilestoneRepoName(ctx context.Context, forge dashboard.Forge, repo string) (string, error) {
	var stored string
	err := s.db.QueryRowContext(ctx,
		`SELECT repo_full_name FROM milestone_reads WHERE forge = ? AND repo_full_name = ? COLLATE NOCASE
		ORDER BY repo_full_name = ? DESC LIMIT 1`, string(forge), repo, repo).Scan(&stored)
	if errors.Is(err, sql.ErrNoRows) {
		return repo, nil
	}
	if err != nil {
		return repo, fmt.Errorf("milestone repository name: %w", err)
	}

	return stored, nil
}

// SetMilestoneState stores a close or reopen the forge accepted, without a
// read: Forgejo sends no webhook for one. A read already running can't undo
// it. A milestone the list doesn't hold marks the repository to be read, and a
// repository never read has nothing to store.
func (s *Store) SetMilestoneState(ctx context.Context, forge dashboard.Forge, repo string, number int, state dashboard.MilestoneState, at time.Time) error {
	tx, err := s.db.BeginTx(ctx, nil)
	if err != nil {
		return fmt.Errorf("set milestone state: %w", err)
	}
	defer func() { _ = tx.Rollback() }()

	res, err := tx.ExecContext(ctx,
		`UPDATE milestones SET state = ?, updated_at = ?
		WHERE forge = ? AND repo_full_name = ? AND number = ? AND removed = 0`,
		string(state), at.UTC(), string(forge), repo, number)
	if err != nil {
		return fmt.Errorf("set milestone state: %w", err)
	}
	n, err := res.RowsAffected()
	if err != nil {
		return fmt.Errorf("set milestone state: %w", err)
	}
	if n == 0 {
		_, err = tx.ExecContext(ctx,
			`UPDATE milestone_reads SET stale = 1 WHERE forge = ? AND repo_full_name = ?`, string(forge), repo)
	} else {
		_, err = tx.ExecContext(ctx,
			`INSERT OR IGNORE INTO milestone_delivered (forge, repo_full_name, number) VALUES (?, ?, ?)`,
			string(forge), repo, number)
	}
	if err != nil {
		return fmt.Errorf("set milestone state: %w", err)
	}
	if err := tx.Commit(); err != nil {
		return fmt.Errorf("set milestone state: %w", err)
	}

	return nil
}

// Milestones returns every stored milestone, by repository then number.
func (s *Store) Milestones(ctx context.Context) ([]dashboard.RepoMilestone, error) {
	rows, err := s.db.QueryContext(ctx,
		`SELECT forge, repo_full_name, number, title, description, state, due_on, open_count, closed_count, url, updated_at
		FROM milestones WHERE removed = 0 ORDER BY forge, repo_full_name, number`)
	if err != nil {
		return nil, fmt.Errorf("list milestones: %w", err)
	}
	defer func() { _ = rows.Close() }()

	var milestones []dashboard.RepoMilestone
	for rows.Next() {
		var m dashboard.RepoMilestone
		var updated sql.NullTime
		if err := rows.Scan(&m.Forge, &m.Repo, &m.Number, &m.Title, &m.Description, &m.State, &m.DueOn,
			&m.OpenCount, &m.ClosedCount, &m.URL, &updated); err != nil {
			return nil, fmt.Errorf("list milestones: %w", err)
		}
		m.UpdatedAt = updated.Time.UTC()
		milestones = append(milestones, m)
	}
	if err := rows.Err(); err != nil {
		return nil, fmt.Errorf("list milestones: %w", err)
	}

	return milestones, nil
}

// MilestoneReads returns where the reading of each repository's milestones
// stands.
func (s *Store) MilestoneReads(ctx context.Context) ([]dashboard.MilestoneRead, error) {
	rows, err := s.db.QueryContext(ctx, `SELECT forge, repo_full_name, read_at, listed_at, failed, stale FROM milestone_reads`)
	if err != nil {
		return nil, fmt.Errorf("list milestone reads: %w", err)
	}
	defer func() { _ = rows.Close() }()

	var reads []dashboard.MilestoneRead
	for rows.Next() {
		var r dashboard.MilestoneRead
		var readAt, listedAt sql.NullTime
		if err := rows.Scan(&r.Forge, &r.Repo, &readAt, &listedAt, &r.Failed, &r.Stale); err != nil {
			return nil, fmt.Errorf("list milestone reads: %w", err)
		}
		if readAt.Valid {
			r.ReadAt = readAt.Time.UTC()
		}
		if listedAt.Valid {
			r.ListedAt = listedAt.Time.UTC()
		}
		reads = append(reads, r)
	}
	if err := rows.Err(); err != nil {
		return nil, fmt.Errorf("list milestone reads: %w", err)
	}

	return reads, nil
}
