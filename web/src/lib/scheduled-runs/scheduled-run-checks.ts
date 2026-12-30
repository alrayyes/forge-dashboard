// What the pipeline checks dialog needs to show a scheduled run's jobs. The run
// is the schedule's last one, not the branch head's, so its jobs are no part of
// the dashboard stream: they are read for the dialog, and read again while it
// is open.

import type { ChecksSource } from '#lib/check-feed.js';
import type { Schema } from '#lib/data/api.js';
import { forgeLabelOf } from '#lib/forges.js';
import { httpHref } from '#lib/main-branches.js';
import type { SourceTarget } from '#lib/PipelineDialog.svelte';
import { NO_JOBS, runChecksSource } from '#lib/run-checks-source.js';
import { formatTime } from '#lib/time.svelte.js';
import { pillOf, type ScheduledRow } from './scheduled-runs.js';

type Run = NonNullable<ScheduledRow['lastRun']>;

function subtitleOf(row: ScheduledRow, run: Run): string {
  const at = run.startedAt ?? run.finishedAt;
  return [
    row.fullName,
    row.name,
    at ? formatTime(at) : '',
    run.commit.slice(0, 7),
  ]
    .filter(Boolean)
    .join(' · ');
}

// The run's own outcome. The row's pill may say something about the schedule
// instead (missed, turned off), which the jobs listed here are no part of.
const runPill = (row: ScheduledRow, run: Run) =>
  pillOf({ ...row, state: 'active', missed: null, lastRun: run });

function jobsOf(row: ScheduledRow): ChecksSource {
  const { forge, fullName, workflow } = row;
  const query = new URLSearchParams({ forge, fullName, workflow });
  return runChecksSource<Schema<'ScheduledRunChecks'>>(
    `/api/v1/checks/scheduled-run/checks?${query}`,
    (body) => ({
      runId: body.run.id,
      subtitle: subtitleOf(row, body.run),
      pill: runPill(row, body.run),
      emptyText: body.reason ?? NO_JOBS,
      runUrl: httpHref(body.run.url) ?? undefined,
    }),
  );
}

/** The dialog's target for the last run of a row that has one. */
export function scheduledRunTarget(
  row: ScheduledRow & { lastRun: Run },
): SourceTarget {
  return {
    subtitle: subtitleOf(row, row.lastRun),
    source: jobsOf(row),
    repo: { forge: row.forge, fullName: row.fullName },
    emptyText: NO_JOBS,
    errorText: `Couldn't load the jobs of ${row.name} in ${row.fullName}`,
    runUrl: httpHref(row.lastRun.url) ?? undefined,
    forgeName: forgeLabelOf(row.forge),
  };
}
