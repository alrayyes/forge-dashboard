// The one place a pull request row's state is composed from the server's
// facts (ci, mergeStatus, behind, autoMerge, allowedActions). The server sends
// facts and no state; what they add up to is decided here, once, so the row,
// the details pop-up and the Bots list cannot disagree (#6877). No DOM here.
//
// The chip is the design's merge-state slot (#6482). Its priority is Conflict,
// Stopped, Waiting for the forge, Behind; a ready row has no chip (none).
// Stopped is a refused merge or an empty pull request only: failing checks (`checks_failing`) are the CI
// pill's to say, and `ci` is passed through untouched so the pill stays Failed.
// The row does not draw this chip yet; the page's pills still follow the older
// helpers, which read the same facts through this function where they agree.

import { findAction } from './allowed-actions.js';
import type { PullRequestItem } from './data/wire.js';

export type MergeChip = 'conflict' | 'stopped' | 'waiting' | 'behind' | 'none';

// What the row waits on that passes by itself: a status the forge hasn't
// reported, CI running, or the forge checking for conflicts.
export type RowWait = 'status-unknown' | 'conflict-check' | 'ci';

export type RowState = {
  // The CI result as the server sent it. Never replaced by Stopped.
  ci: string;
  // `confirmed` is a conflict a person has to fix; `unconfirmed` is one the
  // forge's flag never confirmed (#3308).
  conflict: 'confirmed' | 'unconfirmed' | null;
  chip: MergeChip;
  wait: RowWait | null;
};

type Facts = Pick<
  PullRequestItem,
  | 'ci'
  | 'mergeStatus'
  | 'conflictConfirmed'
  | 'behind'
  | 'autoMerge'
  | 'status'
  | 'allowedActions'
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
    pr.autoMerge?.state === 'stopped' &&
    !NOT_STOPPED_CODES.has(pr.autoMerge.code ?? '');
  const waiting = wait !== null || pr.autoMerge?.state === 'waiting';

  return {
    ci: pr.ci,
    conflict,
    chip: chipOf(pr, { conflict, stopped, waiting }),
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

function chipOf(
  pr: Facts,
  on: { conflict: unknown; stopped: boolean; waiting: boolean },
): MergeChip {
  if (on.conflict) return 'conflict';
  if (on.stopped) return 'stopped';
  if (on.waiting || pr.mergeStatus === 'checking') return 'waiting';
  return pr.behind ? 'behind' : 'none';
}
