// What the Branches page's tabs count (#9375): only what a tab holds that is
// failing, on its way or waiting for someone. Passed and deployed are never
// counted. Each tab counts its own rows by the state the row shows.

import type {
  DeploymentBranch,
  DeployState,
} from './features/deployments/index.js';
import {
  type ScheduledRow,
  scheduleStateOf,
} from './features/scheduled-runs/index.js';
import { environmentState } from './main-branches';
import type { NavCount } from './nav-counts.svelte';

const KINDS = [
  'failed',
  'running',
  'queued',
  'awaitingApproval',
  'missed',
  'turnedOff',
] as const;

type Kind = (typeof KINDS)[number];

// The total is what the counts add up to, and null says there is nothing to
// draw.
function tally(kinds: readonly (Kind | null)[]): NavCount | null {
  const count: NavCount = { total: 0, failed: 0 };
  for (const kind of kinds) {
    if (!kind) continue;
    count[kind] = (count[kind] ?? 0) + 1;
    count.total += 1;
  }
  return count.total ? count : null;
}

/** The Branches tab, from the menu pill's own numbers. */
export function branchesTabCount(branches: NavCount): NavCount | null {
  const kept: NavCount = { total: 0, failed: branches.failed };
  for (const kind of KINDS) {
    const n = branches[kind];
    if (!n) continue;
    kept[kind] = n;
    kept.total += n;
  }
  if (branches.failedRunning) kept.failedRunning = branches.failedRunning;
  if (branches.queuedStarted) kept.queuedStarted = branches.queuedStarted;
  return kept.total ? kept : null;
}

function scheduledKind(row: ScheduledRow): Kind | null {
  switch (scheduleStateOf(row)) {
    case 'failed':
      return 'failed';
    case 'missed':
      return 'missed';
    // One somebody turned off asks nothing of anyone.
    case 'off':
      return row.state === 'disabledInactivity' ? 'turnedOff' : null;
    case 'running': {
      const status = row.lastRun?.status;
      if (status === 'queued') return 'queued';
      return status === 'awaitingApproval' ? 'awaitingApproval' : 'running';
    }
    default:
      return null;
  }
}

export const scheduledTabCount = (
  rows: readonly ScheduledRow[],
): NavCount | null => tally(rows.map(scheduledKind));

const DEPLOY_KINDS: Record<DeployState, Kind | null> = {
  failed: 'failed',
  approval: 'awaitingApproval',
  waiting: 'queued',
  running: 'running',
  deployed: null,
};

export const deploymentsTabCount = (
  branches: readonly DeploymentBranch[],
): NavCount | null =>
  tally(
    branches
      .flatMap((branch) => branch.environments?.items ?? [])
      .map((env) => {
        const state = environmentState(env)?.[0];
        return state ? DEPLOY_KINDS[state] : null;
      }),
  );
