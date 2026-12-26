package settings

import (
	"context"
	"fmt"
	"time"

	"github.com/alrayyes/forge-dashboard/internal/dashboard"
)

// scheduledRunsSchema is the table RecordScheduledRun writes: one row per
// workflow, its newest finished scheduled run. Times are Unix seconds, so that
// they compare as numbers.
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
		PRIMARY KEY (forge, repo_full_name, workflow)
	);
`

// RecordScheduledRun keeps run unless a newer one of its workflow is kept
// already: a higher run id, or a later finish of the same run (a rerun). A run
// heard again writes nothing.
func (s *Store) RecordScheduledRun(ctx context.Context, run dashboard.ScheduledRun) error {
	var finished int64
	if !run.FinishedAt.IsZero() {
		finished = run.FinishedAt.Unix()
	}
	_, err := s.db.ExecContext(ctx, `
		INSERT INTO scheduled_runs (forge, repo_full_name, workflow, run_id, failed, url, commit_sha, finished_at)
		VALUES (?, ?, ?, ?, ?, ?, ?, ?)
		ON CONFLICT (forge, repo_full_name, workflow) DO UPDATE SET
			run_id = excluded.run_id, failed = excluded.failed, url = excluded.url,
			commit_sha = excluded.commit_sha, finished_at = excluded.finished_at
		WHERE excluded.run_id > scheduled_runs.run_id
			OR (excluded.run_id = scheduled_runs.run_id AND excluded.finished_at > scheduled_runs.finished_at)`,
		string(run.Forge), run.Repo, run.Workflow, run.RunID, run.Failed, run.URL, run.Commit, finished)
	if err != nil {
		return fmt.Errorf("settings: record scheduled run: %w", err)
	}

	return nil
}

// FailedScheduledRuns lists the workflows whose newest finished scheduled run
// failed, by repository and workflow.
func (s *Store) FailedScheduledRuns(ctx context.Context) ([]dashboard.ScheduledRun, error) {
	rows, err := s.db.QueryContext(ctx, `
		SELECT forge, repo_full_name, workflow, run_id, url, commit_sha, finished_at
		FROM scheduled_runs WHERE failed ORDER BY forge, repo_full_name, workflow`)
	if err != nil {
		return nil, fmt.Errorf("settings: list scheduled runs: %w", err)
	}
	defer func() { _ = rows.Close() }()

	var out []dashboard.ScheduledRun
	for rows.Next() {
		run := dashboard.ScheduledRun{Failed: true}
		var forge string
		var finished int64
		if err := rows.Scan(&forge, &run.Repo, &run.Workflow, &run.RunID, &run.URL, &run.Commit, &finished); err != nil {
			return nil, fmt.Errorf("settings: scan scheduled run: %w", err)
		}
		run.Forge = dashboard.Forge(forge)
		if finished != 0 {
			run.FinishedAt = time.Unix(finished, 0).UTC()
		}
		out = append(out, run)
	}
	if err := rows.Err(); err != nil {
		return nil, fmt.Errorf("settings: list scheduled runs: %w", err)
	}

	return out, nil
}
