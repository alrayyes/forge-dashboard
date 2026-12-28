package settings

import (
	"context"
	"database/sql"
	"errors"
	"fmt"
	"time"

	"github.com/alrayyes/forge-dashboard/internal/dashboard"
)

// scheduledRunsSchema is the table RecordScheduledRun writes: one row per
// workflow, its newest finished scheduled run, and since when it has been
// failing. Times are Unix seconds, so that they compare as numbers.
const scheduledRunsSchema = `
	CREATE TABLE IF NOT EXISTS scheduled_runs (
		forge TEXT NOT NULL,
		repo_full_name TEXT NOT NULL,
		workflow TEXT NOT NULL,
		run_id INTEGER NOT NULL,
		failed INTEGER NOT NULL,
		url TEXT NOT NULL,
		commit_sha TEXT NOT NULL,
		finished_at INTEGER NOT NULL,
		failing_since INTEGER NOT NULL DEFAULT 0,
		announced INTEGER NOT NULL DEFAULT 0,
		PRIMARY KEY (forge, repo_full_name, workflow)
	);
`

// dateScheduledFailures adds the streak column to a database made before it
// existed. Its failures start their streak at the run that is kept.
func (s *Store) dateScheduledFailures(ctx context.Context) error {
	return s.addColumn(ctx, "scheduled_runs", "failing_since", "scheduled failure streaks",
		`ALTER TABLE scheduled_runs ADD COLUMN failing_since INTEGER NOT NULL DEFAULT 0`,
		`UPDATE scheduled_runs SET failing_since = finished_at WHERE failed`)
}

// keepAnnouncedFailures adds the column that says a streak has been told to a
// database made before it existed. The failures already kept are not news. A
// database that kept none has nothing to mark, so what it reads next is told.
func (s *Store) keepAnnouncedFailures(ctx context.Context) error {
	return s.addColumn(ctx, "scheduled_runs", "announced", "scheduled failure notices",
		`ALTER TABLE scheduled_runs ADD COLUMN announced INTEGER NOT NULL DEFAULT 0`,
		`UPDATE scheduled_runs SET announced = 1 WHERE failed`)
}

// RecordScheduledRun keeps run unless a newer one of its workflow is kept
// already: a higher run id, or a later finish of the same run (a rerun). A run
// heard again writes nothing. A failure after a failure stays in its streak,
// whatever was cancelled or skipped between them, since only passes and
// failures are recorded.
func (s *Store) RecordScheduledRun(ctx context.Context, run dashboard.ScheduledRun) error {
	var finished int64
	if !run.FinishedAt.IsZero() {
		finished = run.FinishedAt.Unix()
	}
	var since int64
	if run.Failed {
		since = finished
	}
	_, err := s.db.ExecContext(ctx, `
		INSERT INTO scheduled_runs (forge, repo_full_name, workflow, run_id, failed, url, commit_sha, finished_at, failing_since)
		VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
		ON CONFLICT (forge, repo_full_name, workflow) DO UPDATE SET
			run_id = excluded.run_id, failed = excluded.failed, url = excluded.url,
			commit_sha = excluded.commit_sha, finished_at = excluded.finished_at,
			failing_since = CASE
				WHEN excluded.failed AND scheduled_runs.failed THEN scheduled_runs.failing_since
				ELSE excluded.failing_since
			END,
			announced = CASE WHEN excluded.failed AND scheduled_runs.failed THEN scheduled_runs.announced ELSE 0 END
		WHERE excluded.run_id > scheduled_runs.run_id
			OR (excluded.run_id = scheduled_runs.run_id AND excluded.finished_at > scheduled_runs.finished_at)`,
		string(run.Forge), run.Repo, run.Workflow, run.RunID, run.Failed, run.URL, run.Commit, finished, since)
	if err != nil {
		return fmt.Errorf("settings: record scheduled run: %w", err)
	}

	return nil
}

// ClaimScheduledFailure marks the workflow's streak of failures as told. It
// answers true, with the streak's date, only to the first caller of a streak:
// false while the workflow passes, or once the streak is claimed.
func (s *Store) ClaimScheduledFailure(ctx context.Context, forge dashboard.Forge, repo, workflow string) (dashboard.ScheduledRun, bool, error) {
	run := dashboard.ScheduledRun{Forge: forge, Repo: repo, Workflow: workflow, Failed: true}
	var since int64
	err := s.db.QueryRowContext(ctx, `
		UPDATE scheduled_runs SET announced = 1
		WHERE forge = ? AND repo_full_name = ? AND workflow = ? AND failed AND NOT announced
		RETURNING failing_since`, string(forge), repo, workflow).Scan(&since)
	if errors.Is(err, sql.ErrNoRows) {
		return dashboard.ScheduledRun{}, false, nil
	}
	if err != nil {
		return dashboard.ScheduledRun{}, false, fmt.Errorf("settings: claim scheduled failure: %w", err)
	}
	if since != 0 {
		run.FailingSince = time.Unix(since, 0).UTC()
	}

	return run, true, nil
}

// FailedScheduledRuns lists the workflows whose newest finished scheduled run
// failed, by repository and workflow.
func (s *Store) FailedScheduledRuns(ctx context.Context) ([]dashboard.ScheduledRun, error) {
	rows, err := s.db.QueryContext(ctx, `
		SELECT forge, repo_full_name, workflow, run_id, url, commit_sha, finished_at, failing_since
		FROM scheduled_runs WHERE failed ORDER BY forge, repo_full_name, workflow`)
	if err != nil {
		return nil, fmt.Errorf("settings: list scheduled runs: %w", err)
	}
	defer func() { _ = rows.Close() }()

	var out []dashboard.ScheduledRun
	for rows.Next() {
		run := dashboard.ScheduledRun{Failed: true}
		var forge string
		var finished, since int64
		if err := rows.Scan(&forge, &run.Repo, &run.Workflow, &run.RunID, &run.URL, &run.Commit, &finished, &since); err != nil {
			return nil, fmt.Errorf("settings: scan scheduled run: %w", err)
		}
		run.Forge = dashboard.Forge(forge)
		if finished != 0 {
			run.FinishedAt = time.Unix(finished, 0).UTC()
		}
		if since != 0 {
			run.FailingSince = time.Unix(since, 0).UTC()
		}
		out = append(out, run)
	}
	if err := rows.Err(); err != nil {
		return nil, fmt.Errorf("settings: list scheduled runs: %w", err)
	}

	return out, nil
}
