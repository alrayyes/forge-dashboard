package settings

import (
	"context"
	"crypto/rand"
	"database/sql"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"slices"
	"time"

	"github.com/alrayyes/forge-dashboard/internal/dashboard"
)

// mergeStackJobsSchema is the table Init adds to the rest of the schema. Like
// the other tables it is created if missing: a later column is added in an
// upgrade step, not a numbered migration.
const mergeStackJobsSchema = `
	CREATE TABLE IF NOT EXISTS merge_stack_jobs (
		id TEXT PRIMARY KEY,
		forge TEXT NOT NULL,
		repo_full_name TEXT NOT NULL,
		base TEXT NOT NULL,
		members TEXT NOT NULL,
		step INTEGER NOT NULL DEFAULT 0,
		phase TEXT NOT NULL DEFAULT '',
		status TEXT NOT NULL,
		code TEXT NOT NULL DEFAULT '',
		message TEXT NOT NULL DEFAULT '',
		retry_at TIMESTAMP,
		created_at TIMESTAMP NOT NULL,
		updated_at TIMESTAMP NOT NULL,
		finished_at TIMESTAMP
	);
`

const mergeStackJobColumns = `id, forge, repo_full_name, base, members, step, phase, status, code, message, retry_at, created_at, updated_at, finished_at`

// liveMergeStackStatuses is the SQL list of statuses that are not final.
const liveMergeStackStatuses = `('queued', 'running')`

// CreateMergeStackJob stores job, giving it an ID, and returns it. It refuses
// with dashboard.ErrMergeStackJobActive when a live job on the same repository
// already holds any of its members, so a stack has one job at a time.
func (s *Store) CreateMergeStackJob(ctx context.Context, job dashboard.MergeStackJob) (dashboard.MergeStackJob, error) {
	tx, err := s.db.BeginTx(ctx, nil)
	if err != nil {
		return dashboard.MergeStackJob{}, fmt.Errorf("settings: create merge stack job: %w", err)
	}
	defer func() { _ = tx.Rollback() }()

	// Take the write lock before reading. A transaction that reads first holds
	// a snapshot, and a create that committed since makes its upgrade to a
	// write fail at once with SQLITE_BUSY, which the busy timeout doesn't
	// retry. Taking it first makes a second create wait, then see the first.
	if _, err := tx.ExecContext(ctx, `UPDATE merge_stack_jobs SET id = id WHERE 0`); err != nil {
		return dashboard.MergeStackJob{}, fmt.Errorf("settings: lock merge stack jobs: %w", err)
	}

	rows, err := tx.QueryContext(ctx,
		`SELECT members FROM merge_stack_jobs WHERE forge = ? AND repo_full_name = ? AND status IN `+liveMergeStackStatuses,
		string(job.Forge), job.Repo)
	if err != nil {
		return dashboard.MergeStackJob{}, fmt.Errorf("settings: look up merge stack jobs: %w", err)
	}
	defer func() { _ = rows.Close() }()
	for rows.Next() {
		var raw string
		if err := rows.Scan(&raw); err != nil {
			return dashboard.MergeStackJob{}, fmt.Errorf("settings: scan merge stack job: %w", err)
		}
		var held []int
		if err := json.Unmarshal([]byte(raw), &held); err != nil {
			return dashboard.MergeStackJob{}, fmt.Errorf("settings: decode merge stack members: %w", err)
		}
		if slices.ContainsFunc(held, func(n int) bool { return slices.Contains(job.Members, n) }) {
			return dashboard.MergeStackJob{}, dashboard.ErrMergeStackJobActive
		}
	}
	if err := rows.Err(); err != nil {
		return dashboard.MergeStackJob{}, fmt.Errorf("settings: look up merge stack jobs: %w", err)
	}
	_ = rows.Close()

	buf := make([]byte, 12)
	if _, err := rand.Read(buf); err != nil {
		return dashboard.MergeStackJob{}, fmt.Errorf("settings: merge stack job id: %w", err)
	}
	job.ID = hex.EncodeToString(buf)
	members, err := json.Marshal(job.Members)
	if err != nil {
		return dashboard.MergeStackJob{}, fmt.Errorf("settings: encode merge stack members: %w", err)
	}
	_, err = tx.ExecContext(ctx,
		`INSERT INTO merge_stack_jobs (`+mergeStackJobColumns+`) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
		job.ID, string(job.Forge), job.Repo, job.Base, string(members), job.Step, string(job.Phase), string(job.Status),
		string(job.Code), job.Message, nullTime(job.RetryAt), job.CreatedAt.UTC(), job.UpdatedAt.UTC(), nullTime(job.FinishedAt))
	if err != nil {
		return dashboard.MergeStackJob{}, fmt.Errorf("settings: insert merge stack job: %w", err)
	}
	if err := tx.Commit(); err != nil {
		return dashboard.MergeStackJob{}, fmt.Errorf("settings: create merge stack job: %w", err)
	}

	return job, nil
}

// SaveMergeStackJob writes job's progress and reports whether a live job with
// its ID is stored. A final job takes no more saves, so a stale copy of one
// can't bring it back to life.
func (s *Store) SaveMergeStackJob(ctx context.Context, job dashboard.MergeStackJob) (bool, error) {
	res, err := s.db.ExecContext(ctx,
		`UPDATE merge_stack_jobs SET step = ?, phase = ?, status = ?, code = ?, message = ?, retry_at = ?, updated_at = ?, finished_at = ? WHERE id = ? AND status IN `+liveMergeStackStatuses,
		job.Step, string(job.Phase), string(job.Status), string(job.Code), job.Message, nullTime(job.RetryAt), job.UpdatedAt.UTC(), nullTime(job.FinishedAt), job.ID)
	if err != nil {
		return false, fmt.Errorf("settings: save merge stack job: %w", err)
	}
	n, err := res.RowsAffected()
	if err != nil {
		return false, fmt.Errorf("settings: save merge stack job: %w", err)
	}

	return n > 0, nil
}

// MergeStackJob reads one job, and reports whether it exists.
func (s *Store) MergeStackJob(ctx context.Context, id string) (dashboard.MergeStackJob, bool, error) {
	job, err := scanMergeStackJob(s.db.QueryRowContext(ctx, `SELECT `+mergeStackJobColumns+` FROM merge_stack_jobs WHERE id = ?`, id))
	if errors.Is(err, sql.ErrNoRows) {
		return dashboard.MergeStackJob{}, false, nil
	}
	if err != nil {
		return dashboard.MergeStackJob{}, false, fmt.Errorf("settings: read merge stack job: %w", err)
	}

	return job, true, nil
}

// LiveMergeStackJobs is every job that has not finished, oldest first: what a
// restarted server resumes.
func (s *Store) LiveMergeStackJobs(ctx context.Context) ([]dashboard.MergeStackJob, error) {
	rows, err := s.db.QueryContext(ctx,
		`SELECT `+mergeStackJobColumns+` FROM merge_stack_jobs WHERE status IN `+liveMergeStackStatuses+` ORDER BY created_at, id`)
	if err != nil {
		return nil, fmt.Errorf("settings: list merge stack jobs: %w", err)
	}
	defer func() { _ = rows.Close() }()

	out := []dashboard.MergeStackJob{}
	for rows.Next() {
		job, err := scanMergeStackJob(rows)
		if err != nil {
			return nil, fmt.Errorf("settings: scan merge stack job: %w", err)
		}
		out = append(out, job)
	}
	if err := rows.Err(); err != nil {
		return nil, fmt.Errorf("settings: list merge stack jobs: %w", err)
	}

	return out, nil
}

// PruneMergeStackJobs drops final jobs that finished before cutoff.
func (s *Store) PruneMergeStackJobs(ctx context.Context, cutoff time.Time) error {
	_, err := s.db.ExecContext(ctx,
		`DELETE FROM merge_stack_jobs WHERE status NOT IN `+liveMergeStackStatuses+` AND finished_at < ?`, cutoff.UTC())
	if err != nil {
		return fmt.Errorf("settings: prune merge stack jobs: %w", err)
	}

	return nil
}

func scanMergeStackJob(row rowScanner) (dashboard.MergeStackJob, error) {
	var (
		j                                   dashboard.MergeStackJob
		forge, members, phase, status, code string
		retryAt, finishedAt                 sql.NullTime
	)
	if err := row.Scan(&j.ID, &forge, &j.Repo, &j.Base, &members, &j.Step, &phase, &status, &code, &j.Message, &retryAt, &j.CreatedAt, &j.UpdatedAt, &finishedAt); err != nil {
		return dashboard.MergeStackJob{}, err //nolint:wrapcheck // callers add the operation
	}
	if err := json.Unmarshal([]byte(members), &j.Members); err != nil {
		return dashboard.MergeStackJob{}, fmt.Errorf("decode members: %w", err)
	}
	j.Forge, j.Phase, j.Status, j.Code = dashboard.Forge(forge), dashboard.MergeStackPhase(phase), dashboard.MergeStackStatus(status), dashboard.ActionCode(code)
	j.CreatedAt, j.UpdatedAt = j.CreatedAt.UTC(), j.UpdatedAt.UTC()
	if retryAt.Valid {
		at := retryAt.Time.UTC()
		j.RetryAt = &at
	}
	if finishedAt.Valid {
		at := finishedAt.Time.UTC()
		j.FinishedAt = &at
	}

	return j, nil
}

// nullTime is t as a column value, NULL when unset.
func nullTime(t *time.Time) any {
	if t == nil {
		return nil
	}

	return t.UTC()
}
