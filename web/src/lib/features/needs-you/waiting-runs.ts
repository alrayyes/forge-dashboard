// A run that only waits, in a repository whose runners are all offline, waits
// for a runner. The server says which runners are offline and whether any other
// is online; the page says which rows only wait. Nothing here matches a run's
// labels to a runner, so a repository with another runner online says nothing.

import type { MainBranch } from '#lib/main-branches.js';
import { elapsed } from '#lib/time.svelte.js';
import type { OfflineRunner } from './offline-runners.js';

type Row = Pick<MainBranch, 'forge' | 'fullName' | 'status' | 'queuedOnly'> & {
  commit?: { committedAt?: string | null } | null;
};

// A timestamp as an instant. Times with different UTC offsets sort by text in
// the wrong order, so they are compared as instants. A value that is not a date
// sorts last.
const instant = (iso: string) => {
  const time = Date.parse(iso);
  return Number.isNaN(time) ? Number.POSITIVE_INFINITY : time;
};

const sameRepo = (row: Row, runner: OfflineRunner) =>
  row.forge === runner.forge && row.fullName === runner.fullName;

// The offline runner, longest first, that the row's run waits for.
export function runnerHolding(
  row: Row,
  runners: readonly OfflineRunner[],
): OfflineRunner | undefined {
  if (row.status !== 'running' || row.queuedOnly !== true) return undefined;
  return runners
    .filter((r) => r.noRunnerOnline && sameRepo(row, r))
    .sort((a, b) => instant(a.offlineSince) - instant(b.offlineSince))[0];
}

export const isWaitingForRunner = (
  row: Row,
  runners: readonly OfflineRunner[],
): boolean => runnerHolding(row, runners) !== undefined;

// How many rows wait for this runner's repository to get one back.
export function waitingRunCount(
  runner: OfflineRunner,
  rows: readonly Row[],
): number {
  return rows.filter((row) => runnerHolding(row, [runner]) !== undefined)
    .length;
}

// The run can't have waited longer than the runner has been seen offline, nor
// than the commit it is for has existed: the later of the two.
export function waitingSince(row: Row, runner: OfflineRunner): string {
  const committed = row.commit?.committedAt;
  return committed && Date.parse(committed) > Date.parse(runner.offlineSince)
    ? committed
    : runner.offlineSince;
}

export const noRunnerNotice = 'No runner is online to take this run.';

// "3 h" from "3 h ago"; a minute or less has no age to give.
export function waitedFor(iso: string, now?: number): string {
  const since = elapsed(iso, now);
  return !since || since === 'just now' ? 'under a minute' : since;
}

type Pull = { forge: string; repo: string; updatedAt?: string | null };

type Queued = Pick<Pull, 'forge' | 'repo'>;

const pullRow = (pull: Queued, queued: boolean): Row => ({
  forge: pull.forge as Row['forge'],
  fullName: pull.repo,
  status: 'running',
  queuedOnly: queued,
});

// What the pipeline dialog of a pull request says under its pill.
export const pullRunnerNotice = (
  pull: Queued,
  queued: boolean,
  runners: readonly OfflineRunner[],
): string | undefined =>
  isWaitingForRunner(pullRow(pull, queued), runners)
    ? noRunnerNotice
    : undefined;

// A pull request row has no commit date, so the time it last changed stands in
// for it. Any push changes it, so the wait is never said to be longer than the
// head commit has existed.
export function pullRunnerWait(
  pull: Pull,
  queued: boolean,
  runners: readonly OfflineRunner[],
  now?: number,
): string | undefined {
  const row: Row = {
    ...pullRow(pull, queued),
    commit: { committedAt: pull.updatedAt },
  };
  const holder = runnerHolding(row, runners);
  if (!holder) return undefined;
  return `${noRunnerNotice} Waiting for ${waitedFor(waitingSince(row, holder), now)}.`;
}
