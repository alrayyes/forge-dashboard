// What the pipeline checks dialog needs to show a scheduled run's jobs. The run
// is the schedule's last one, not the branch head's, so its jobs are no part of
// the dashboard stream: they are read for the dialog, and read again while it
// is open.

import type { ChecksSource, SourceMessage } from '#lib/check-feed.js';
import type { Schema } from '#lib/data/api.js';
import { forgeLabelOf } from '#lib/forges.js';
import { httpHref } from '#lib/main-branches.js';
import type { SourceTarget } from '#lib/PipelineDialog.svelte';
import { pollWhileVisible } from '#lib/poll-while-visible.js';
import { send } from '#lib/run-workflow.js';
import { formatTime } from '#lib/time.svelte.js';
import { pillOf, type ScheduledRow } from './scheduled-runs.js';

type Run = NonNullable<ScheduledRow['lastRun']>;

const NO_JOBS = 'No jobs were found for this run.';
const UNREADABLE = "The server's answer couldn't be read.";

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

const refusalOf = (body: { error?: unknown } | null) =>
  typeof body?.error === 'string' && body.error
    ? body.error
    : "The server didn't say why.";

const isJobList = (body: unknown): body is Schema<'ScheduledRunChecks'> =>
  Array.isArray((body as Schema<'ScheduledRunChecks'> | null)?.checks);

async function readJobs(row: ScheduledRow): Promise<SourceMessage> {
  const { forge, fullName, workflow } = row;
  const query = new URLSearchParams({ forge, fullName, workflow });
  try {
    const res = await send(`/api/v1/checks/scheduled-run/checks?${query}`, {
      headers: { Accept: 'application/json' },
    });
    const body = await res.json().catch(() => null);
    if (!res.ok) return { error: refusalOf(body) };
    if (!isJobList(body)) return { error: UNREADABLE };
    return {
      checks: body.checks,
      heading: {
        runId: body.run.id,
        subtitle: subtitleOf(row, body.run),
        pill: runPill(row, body.run),
        emptyText: body.reason ?? NO_JOBS,
        runUrl: httpHref(body.run.url) ?? undefined,
      },
    };
  } catch (err) {
    return { error: (err as Error).message };
  }
}

function jobsOf(row: ScheduledRow): ChecksSource {
  let listener: ((message: SourceMessage) => void) | null = null;
  // Only the newest read is delivered, so a slow one can't undo a later one.
  let newest = 0;
  async function read(): Promise<boolean> {
    const mine = ++newest;
    const message = await readJobs(row);
    if (mine !== newest) return true;
    listener?.(message);
    return !('error' in message);
  }
  return {
    watch(next) {
      listener = next;
      void read();
      const stop = pollWhileVisible(() => void read());
      return () => {
        stop();
        listener = null;
      };
    },
    refresh: read,
  };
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
