// The one place a pull request row's state is composed from the server's
// facts (ci, mergeStatus, behind, autoMerge, allowedActions). The server sends
// facts and no state; what they add up to is decided here, once, so the row,
// the details pop-up and the Bots list cannot disagree (#6877). No DOM here.
//
// The chip is the design's merge-state slot (#6482). Its priority is Conflict,
// Stopped, Waiting for the forge, Behind; a ready row has no chip (none).
// Stopped is a refused merge, a drop from the merge queue or an empty pull
// request only: failing checks (`checks_failing`) are the CI pill's to say
// (effective-ci.ts).
// The row draws Stopped and Behind from it. Conflict and Waiting for the forge
// still follow the page's older helpers, which read the same facts through
// this function where they agree.

import { findAction } from './data/allowed-actions.js';
import type { PullRequestItem } from './data/wire.js';

// Asked here rather than of merge-queue.ts, whose words would then ship with
// every page's first load (#8706).
export function isQueued(item: Pick<PullRequestItem, 'mergeQueuePlace'>) {
  return item.mergeQueuePlace?.state === 'queued';
}

export function isDropped(item: Pick<PullRequestItem, 'mergeQueuePlace'>) {
  return item.mergeQueuePlace?.state === 'dropped';
}

export type MergeChip = 'conflict' | 'stopped' | 'waiting' | 'behind' | 'none';

// What the row waits on that passes by itself: a status the forge hasn't
// reported, CI running, or the forge checking for conflicts.
type RowWait = 'status-unknown' | 'conflict-check' | 'ci';

export type RowState = {
  // `confirmed` is a conflict a person has to fix; `unconfirmed` is one the
  // forge's flag never confirmed (#3308).
  conflict: 'confirmed' | 'unconfirmed' | null;
  chip: MergeChip;
  // The chip's words: "Behind main", or "Behind base" when the base branch is
  // unknown, never "Behind " with a blank (#6482). Null when there is no chip.
  chipLabel: string | null;
  wait: RowWait | null;
};

type Facts = Pick<
  PullRequestItem,
  | 'mergeStatus'
  | 'conflictConfirmed'
  | 'behind'
  | 'autoMerge'
  | 'status'
  | 'allowedActions'
  | 'empty'
  | 'baseBranch'
  | 'mergeQueuePlace'
>;

// A stopped auto-merge that is not a refusal: a failing check is the CI pill's
// word, and a conflict is the Conflict chip's.
const NOT_STOPPED_CODES = new Set(['checks_failing', 'conflict']);

// `ciDone` is the CI pill's say (the live jobs, not the snapshot), so a wait on
// CI that it has moved past is none.
export function rowState(
  pr: Facts,
  { ciDone = false }: { ciDone?: boolean } = {},
): RowState {
  const conflict = conflictOf(pr);
  const wait = waitOf(pr, ciDone);
  const stopped =
    isDropped(pr) ||
    (pr.autoMerge?.state === 'stopped' &&
      !NOT_STOPPED_CODES.has(pr.autoMerge.code ?? ''));
  const waiting = wait !== null || pr.autoMerge?.state === 'waiting';

  const chip = chipOf(pr, { conflict, stopped, waiting, wait });

  return {
    conflict,
    chip,
    chipLabel: labelOf(chip, pr.baseBranch),
    wait,
  };
}

function conflictOf(pr: Facts): RowState['conflict'] {
  if (pr.mergeStatus !== 'conflicting') return null;
  return pr.conflictConfirmed === false ? 'unconfirmed' : 'confirmed';
}

function waitOf(pr: Facts, ciDone: boolean): RowWait | null {
  const code = findAction(pr, 'merge')?.blocked?.code;
  if (code === 'status_unknown') return 'status-unknown';
  if (code !== 'checks_pending') return null;
  const snapshotWaitsOnCi =
    pr.status?.code === 'checks_pending' && pr.mergeStatus !== 'checking';
  if (snapshotWaitsOnCi && ciDone) return null;
  return pr.mergeStatus === 'checking' ? 'conflict-check' : 'ci';
}

const LABELS: Record<Exclude<MergeChip, 'behind' | 'none'>, string> = {
  conflict: 'Conflict',
  stopped: 'Stopped',
  waiting: 'Waiting for the forge',
};

function labelOf(chip: MergeChip, base: string | undefined): string | null {
  if (chip === 'none') return null;
  if (chip === 'behind') return `Behind ${base?.trim() || 'base'}`;
  return LABELS[chip];
}

// Behind outranks a wait that passes by itself (CI running, an armed
// auto-merge): auto-merge cannot land while the branch is behind (#4578). A
// wait on the forge's own answer outranks it, since "behind" may not be true
// yet.
function chipOf(
  pr: Facts,
  on: {
    conflict: unknown;
    stopped: boolean;
    waiting: boolean;
    wait: RowWait | null;
  },
): MergeChip {
  if (on.conflict) return 'conflict';
  if (on.stopped) return 'stopped';
  // The queue updates and checks it from here, so nothing else is news.
  if (isQueued(pr)) return 'none';
  if (on.wait === 'status-unknown' || on.wait === 'conflict-check')
    return 'waiting';
  if (pr.mergeStatus === 'checking') return 'waiting';
  if (pr.behind && !pr.empty) return 'behind';
  return on.waiting ? 'waiting' : 'none';
}
