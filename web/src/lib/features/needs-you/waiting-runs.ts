// A run that only waits, in a repository whose runners are all offline, waits
// for a runner. The server says which runners are offline and whether any other
// is online; the page says which rows only wait. Nothing here matches a run's
// labels to a runner, so a repository with another runner online says nothing.

import type { MainBranch } from '#lib/main-branches.js';
import type { OfflineRunner } from './offline-runners.js';

type Row = Pick<MainBranch, 'forge' | 'fullName' | 'status' | 'queuedOnly'> & {
  commit?: { committedAt?: string | null } | null;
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
    .sort((a, b) => a.offlineSince.localeCompare(b.offlineSince))[0];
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
  return committed && committed > runner.offlineSince
    ? committed
    : runner.offlineSince;
}
