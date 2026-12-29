package settings

import (
	"context"
	"database/sql"
	"encoding/json"
	"errors"
	"fmt"
	"slices"
	"time"

	"github.com/alrayyes/forge-dashboard/internal/dashboard"
)

// workflowSchedulesSchema keeps the scheduled workflows of each repository
// with their last scheduled run, and where reading each repository stands.
// Times are Unix seconds, zero for none.
const workflowSchedulesSchema = `
	CREATE TABLE IF NOT EXISTS workflow_schedule_reads (
		forge TEXT NOT NULL,
		repo_full_name TEXT NOT NULL,
		read_at INTEGER NOT NULL DEFAULT 0,
		head TEXT NOT NULL DEFAULT '',
		reason TEXT NOT NULL DEFAULT '',
		PRIMARY KEY (forge, repo_full_name)
	);
	CREATE TABLE IF NOT EXISTS workflow_schedules (
		forge TEXT NOT NULL,
		repo_full_name TEXT NOT NULL,
		workflow TEXT NOT NULL,
		name TEXT NOT NULL,
		url TEXT NOT NULL,
		schedules TEXT NOT NULL,
		state TEXT NOT NULL,
		dispatchable INTEGER NOT NULL,
		since INTEGER NOT NULL,
		run_id INTEGER NOT NULL DEFAULT 0,
		run_status TEXT NOT NULL DEFAULT '',
		run_url TEXT NOT NULL DEFAULT '',
		run_commit TEXT NOT NULL DEFAULT '',
		run_started_at INTEGER NOT NULL DEFAULT 0,
		run_finished_at INTEGER NOT NULL DEFAULT 0,
		run_created_at INTEGER NOT NULL DEFAULT 0,
		run_read_at INTEGER NOT NULL DEFAULT 0,
		run_reason TEXT NOT NULL DEFAULT 'notReadYet',
		hand_run TEXT NOT NULL DEFAULT '',
		seen_run_id INTEGER NOT NULL DEFAULT 0,
		PRIMARY KEY (forge, repo_full_name, workflow)
	);
`

// keepRunCreationTimes adds the column for when a run was made to a database
// made before it existed. The next collection fills it.
func (s *Store) keepRunCreationTimes(ctx context.Context) error {
	return s.addColumn(ctx, "workflow_schedules", "run_created_at", "scheduled run creation times",
		`ALTER TABLE workflow_schedules ADD COLUMN run_created_at INTEGER NOT NULL DEFAULT 0`)
}

// keepHandRuns adds the column for the newest run by hand to a database made
// before it existed. The next collection fills it.
func (s *Store) keepHandRuns(ctx context.Context) error {
	return s.addColumn(ctx, "workflow_schedules", "hand_run", "runs by hand",
		`ALTER TABLE workflow_schedules ADD COLUMN hand_run TEXT NOT NULL DEFAULT ''`)
}

// keepNewestRunIDs adds the column for the highest run id kept to a database
// made before it existed, starting at the run each row holds.
func (s *Store) keepNewestRunIDs(ctx context.Context) error {
	return s.addColumn(ctx, "workflow_schedules", "seen_run_id", "newest scheduled run ids",
		`ALTER TABLE workflow_schedules ADD COLUMN seen_run_id INTEGER NOT NULL DEFAULT 0`,
		`UPDATE workflow_schedules SET seen_run_id = run_id`)
}

// keepTurnedOnTimes adds the column for when a workflow was last turned on to a
// database made before it existed.
func (s *Store) keepTurnedOnTimes(ctx context.Context) error {
	return s.addColumn(ctx, "workflow_schedules", "turned_on_at", "turned on times",
		`ALTER TABLE workflow_schedules ADD COLUMN turned_on_at INTEGER NOT NULL DEFAULT 0`)
}

func unixOrZero(t time.Time) int64 {
	if t.IsZero() {
		return 0
	}

	return t.Unix()
}

func fromUnix(seconds int64) time.Time {
	if seconds == 0 {
		return time.Time{}
	}

	return time.Unix(seconds, 0).UTC()
}

// ScheduleIgnoredRepos implements dashboard.ScheduleStore. It follows the list,
// which hides a repository whose pull requests are ignored.
func (s *Store) ScheduleIgnoredRepos(ctx context.Context) (map[string]bool, error) {
	scopes, err := s.IgnoredRepos(ctx)
	if err != nil {
		return nil, err
	}
	ignored := make(map[string]bool, len(scopes))
	for key, scope := range scopes {
		ignored[key] = scope.PRs
	}

	return ignored, nil
}

// ScheduleReads implements dashboard.ScheduleStore.
func (s *Store) ScheduleReads(ctx context.Context) ([]dashboard.ScheduleRead, error) {
	rows, err := s.db.QueryContext(ctx, `
		SELECT forge, repo_full_name, read_at, head, reason FROM workflow_schedule_reads ORDER BY forge, repo_full_name`)
	if err != nil {
		return nil, fmt.Errorf("settings: list schedule reads: %w", err)
	}
	defer func() { _ = rows.Close() }()

	var out []dashboard.ScheduleRead
	for rows.Next() {
		var read dashboard.ScheduleRead
		var at int64
		if err := rows.Scan(&read.Forge, &read.Repo, &at, &read.Head, &read.Reason); err != nil {
			return nil, fmt.Errorf("settings: scan schedule read: %w", err)
		}
		read.ReadAt = fromUnix(at)
		out = append(out, read)
	}
	if err := rows.Err(); err != nil {
		return nil, fmt.Errorf("settings: list schedule reads: %w", err)
	}

	return out, nil
}

// WorkflowSchedules implements dashboard.ScheduleStore.
func (s *Store) WorkflowSchedules(ctx context.Context) ([]dashboard.StoredSchedule, error) {
	rows, err := s.db.QueryContext(ctx, `
		SELECT forge, repo_full_name, workflow, name, url, schedules, state, dispatchable, since,
			w.run_id, run_status, run_url, run_commit, run_started_at, run_finished_at, run_read_at, run_reason,
			run_created_at, hand_run, seen_run_id, turned_on_at, COALESCE(r.run_id, 0), COALESCE(r.finished_at, 0)
		FROM workflow_schedules w
		LEFT JOIN (SELECT forge, repo_full_name, workflow, run_id, finished_at FROM scheduled_runs) r
			USING (forge, repo_full_name, workflow)
		ORDER BY forge, repo_full_name, workflow`)
	if err != nil {
		return nil, fmt.Errorf("settings: list workflow schedules: %w", err)
	}
	defer func() { _ = rows.Close() }()

	var out []dashboard.StoredSchedule
	for rows.Next() {
		stored, err := scanSchedule(rows)
		if err != nil {
			return nil, err
		}
		out = append(out, stored)
	}
	if err := rows.Err(); err != nil {
		return nil, fmt.Errorf("settings: list workflow schedules: %w", err)
	}

	return out, nil
}

func scanSchedule(rows *sql.Rows) (dashboard.StoredSchedule, error) {
	var w dashboard.StoredSchedule
	var run dashboard.ScheduleRun
	var lines, hand string
	var since, turnedOnAt, started, finished, readAt, created, delivered int64
	err := rows.Scan(&w.Forge, &w.Repo, &w.File, &w.Name, &w.URL, &lines, &w.State, &w.Dispatchable, &since,
		&run.ID, &run.Status, &run.URL, &run.Commit, &started, &finished, &readAt, &w.RunReason, &created, &hand, &w.NewestRunID, &turnedOnAt,
		&w.DeliveredRunID, &delivered)
	if err != nil {
		return w, fmt.Errorf("settings: scan workflow schedule: %w", err)
	}
	if err := json.Unmarshal([]byte(lines), &w.Schedules); err != nil {
		return w, fmt.Errorf("settings: read cron lines: %w", err)
	}
	if hand != "" {
		if err := json.Unmarshal([]byte(hand), &w.HandRun); err != nil {
			return w, fmt.Errorf("settings: read a run by hand: %w", err)
		}
	}
	w.Since, w.RunReadAt, w.TurnedOnAt = fromUnix(since), fromUnix(readAt), fromUnix(turnedOnAt)
	w.DeliveredRunFinishedAt = fromUnix(delivered)
	if run.ID != 0 {
		run.CreatedAt, run.StartedAt, run.FinishedAt = fromUnix(created), fromUnix(started), fromUnix(finished)
		w.LastRun = &run
	}

	return w, nil
}

// SaveWorkflowSchedules implements dashboard.ScheduleStore.
func (s *Store) SaveWorkflowSchedules(ctx context.Context, forge dashboard.Forge, repo, head string, workflows []dashboard.WorkflowSchedule, at time.Time) error {
	return s.inWriteTx(ctx, "save workflow schedules", func(tx *sql.Tx) error {
		_, err := tx.ExecContext(ctx, `
			INSERT INTO workflow_schedule_reads (forge, repo_full_name, read_at, head) VALUES (?, ?, ?, ?)
			ON CONFLICT (forge, repo_full_name) DO UPDATE SET read_at = excluded.read_at, head = excluded.head, reason = ''`,
			forge, repo, at.Unix(), head)
		if err != nil {
			return err //nolint:wrapcheck // inWriteTx names the step
		}
		if err := dropSchedulesBut(ctx, tx, forge, repo, workflows); err != nil {
			return err
		}
		for _, wf := range workflows {
			if err := saveSchedule(ctx, tx, forge, repo, wf, at); err != nil {
				return err
			}
		}

		return nil
	})
}

// dropSchedulesBut removes the repository's workflows that aren't in kept.
func dropSchedulesBut(ctx context.Context, tx *sql.Tx, forge dashboard.Forge, repo string, kept []dashboard.WorkflowSchedule) error {
	names := make([]string, 0, len(kept))
	for _, wf := range kept {
		names = append(names, wf.File)
	}
	list, err := json.Marshal(names)
	if err != nil {
		return err //nolint:wrapcheck // inWriteTx names the step
	}
	_, err = tx.ExecContext(ctx, `
		DELETE FROM workflow_schedules WHERE forge = ? AND repo_full_name = ?
			AND workflow NOT IN (SELECT value FROM json_each(?))`, forge, repo, string(list))

	return err //nolint:wrapcheck // inWriteTx names the step
}

func saveSchedule(ctx context.Context, tx *sql.Tx, forge dashboard.Forge, repo string, wf dashboard.WorkflowSchedule, at time.Time) error {
	lines, err := json.Marshal(wf.Schedules)
	if err != nil {
		return err //nolint:wrapcheck // inWriteTx names the step
	}
	since := at.Unix()
	var oldLines string
	var oldState dashboard.WorkflowState
	var oldSince, turnedOnAt int64
	err = tx.QueryRowContext(ctx,
		`SELECT schedules, state, since, turned_on_at FROM workflow_schedules WHERE forge = ? AND repo_full_name = ? AND workflow = ?`,
		forge, repo, wf.File).Scan(&oldLines, &oldState, &oldSince, &turnedOnAt)
	switch {
	case errors.Is(err, sql.ErrNoRows):
	case err != nil:
		return err //nolint:wrapcheck // inWriteTx names the step
	case turnedOn(oldState, wf.State):
		turnedOnAt = at.Unix()
	case oldLines == string(lines):
		since = oldSince
	}
	_, err = tx.ExecContext(ctx, `
		INSERT INTO workflow_schedules (forge, repo_full_name, workflow, name, url, schedules, state, dispatchable, since, turned_on_at)
		VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
		ON CONFLICT (forge, repo_full_name, workflow) DO UPDATE SET
			name = excluded.name, url = excluded.url, schedules = excluded.schedules,
			state = excluded.state, dispatchable = excluded.dispatchable, since = excluded.since,
			turned_on_at = excluded.turned_on_at`,
		forge, repo, wf.File, wf.Name, wf.URL, string(lines), wf.State, wf.Dispatchable, since, turnedOnAt)

	return err //nolint:wrapcheck // inWriteTx names the step
}

// turnedOn says a forge that had turned a workflow off runs it again.
func turnedOn(before, after dashboard.WorkflowState) bool {
	off := []dashboard.WorkflowState{dashboard.WorkflowDisabledInactivity, dashboard.WorkflowDisabledManually, dashboard.WorkflowDisabledFork}

	return slices.Contains(off, before) && !slices.Contains(off, after)
}

// FailWorkflowSchedules implements dashboard.ScheduleStore.
func (s *Store) FailWorkflowSchedules(ctx context.Context, forge dashboard.Forge, repo string, reason dashboard.ScheduleReason) error {
	return s.inWriteTx(ctx, "note a failed schedule read", func(tx *sql.Tx) error {
		_, err := tx.ExecContext(ctx, `
			INSERT INTO workflow_schedule_reads (forge, repo_full_name, reason) VALUES (?, ?, ?)
			ON CONFLICT (forge, repo_full_name) DO UPDATE SET reason = excluded.reason`, forge, repo, reason)
		if err != nil {
			return err //nolint:wrapcheck // inWriteTx names the step
		}
		_, err = tx.ExecContext(ctx,
			`UPDATE workflow_schedules SET run_reason = ? WHERE forge = ? AND repo_full_name = ?`, reason, forge, repo)

		return err //nolint:wrapcheck // inWriteTx names the step
	})
}

// SaveScheduledLastRun implements dashboard.ScheduleStore.
func (s *Store) SaveScheduledLastRun(ctx context.Context, forge dashboard.Forge, repo, file string, run *dashboard.ScheduleRun, at time.Time) error {
	var kept dashboard.ScheduleRun
	if run != nil {
		kept = *run
	}
	_, err := s.db.ExecContext(ctx, `
		UPDATE workflow_schedules SET run_id = ?, run_status = ?, run_url = ?, run_commit = ?,
			run_started_at = ?, run_finished_at = ?, run_created_at = ?, run_read_at = ?, run_reason = '',
			seen_run_id = MAX(seen_run_id, ?)
		WHERE forge = ? AND repo_full_name = ? AND workflow = ?`,
		kept.ID, kept.Status, kept.URL, kept.Commit, unixOrZero(kept.StartedAt), unixOrZero(kept.FinishedAt), unixOrZero(kept.CreatedAt), at.Unix(), kept.ID, forge, repo, file)
	if err != nil {
		return fmt.Errorf("settings: save a scheduled run: %w", err)
	}

	return nil
}

// SaveScheduledHandRun implements dashboard.ScheduleStore.
func (s *Store) SaveScheduledHandRun(ctx context.Context, forge dashboard.Forge, repo, file string, run *dashboard.ScheduleRun) error {
	var kept []byte
	if run != nil {
		var err error
		if kept, err = json.Marshal(run); err != nil {
			return fmt.Errorf("settings: encode a run by hand: %w", err)
		}
	}
	_, err := s.db.ExecContext(ctx,
		`UPDATE workflow_schedules SET hand_run = ? WHERE forge = ? AND repo_full_name = ? AND workflow = ?`,
		string(kept), forge, repo, file)
	if err != nil {
		return fmt.Errorf("settings: save a run by hand: %w", err)
	}

	return nil
}

// FailScheduledLastRun implements dashboard.ScheduleStore.
func (s *Store) FailScheduledLastRun(ctx context.Context, forge dashboard.Forge, repo, file string, reason dashboard.ScheduleReason) error {
	_, err := s.db.ExecContext(ctx,
		`UPDATE workflow_schedules SET run_reason = ? WHERE forge = ? AND repo_full_name = ? AND workflow = ?`,
		reason, forge, repo, file)
	if err != nil {
		return fmt.Errorf("settings: note a failed scheduled run read: %w", err)
	}

	return nil
}
