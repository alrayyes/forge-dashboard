// The one place a pull request's CI is worked out (#8114): the snapshot's
// answer (`ci`, `checks`, `failingCi`, `queuedOnly`) and the live fold of the
// jobs laid over it. The row's pill and the menu counts read it. A reader never
// combines the two itself, so they cannot disagree about the same pull
// request. Which fold stands over a snapshot is decided here too. No DOM here.

import type { CheckCounts } from './check-counts';
import {
  outrunBySnapshot,
  type PullRequestFold,
  parseRunAwaitingApproval,
  snapshotOf,
} from './pr-fold';
import { isQueuedRun } from './ui/ci-pill-model';

// What the snapshot says about a pull request's pipeline.
export type SnapshotCi = {
  ci?: string;
  checks?: unknown;
  // Failing, and not only because a run waits for approval.
  failingCi?: boolean;
  // Pending with every check waiting for a runner.
  queuedOnly?: boolean;
  runAwaitingApproval?: string;
};

export type EffectiveCi = {
  // The pill's state: pending, failure, success, cancelled or none.
  status: string;
  // The counts the pill draws, when there are any.
  counts: CheckCounts | PullRequestFold['counts'] | undefined;
  // A run is held for approval.
  awaiting: boolean;
  // The server's queuedOnly, which the Running and Queued filters read.
  queuedOnly: boolean;
  // Failing, not only for a run held for approval.
  failing: boolean;
  // The pill's own, looser word for a pipeline that waits for a runner.
  reportsQueued: boolean | undefined;
  // Read from a fold, not the snapshot.
  live: boolean;
};

// The server's queuedOnly, as worked out from a fold. Stricter than the row's
// pill: a check held, ungradable or never reported beside a queued one keeps
// the run running (#7306).
function foldQueuedOnly(fold: PullRequestFold): boolean {
  const { held, unknown, unreported } = fold.counts;

  return (
    !fold.awaiting &&
    !held &&
    !unknown &&
    !unreported &&
    isQueuedRun(fold.reportsQueued, fold.counts)
  );
}

// The fold a row stands on: the open dialog's jobs win for their row, then the
// jobs of a row the page watches. A fold kept after its dialog closed only
// stands while the snapshot is the one it was kept over: a newer snapshot has
// the newer word (#7713), and so does one the snapshot has passed since
// (#8087). Null leaves the server's answer.
export function standingFold(
  item: SnapshotCi,
  open: PullRequestFold | null | undefined,
  watched: PullRequestFold | null | undefined,
): PullRequestFold | null {
  const kept =
    watched !== null &&
    watched !== undefined &&
    !outrunBySnapshot(watched, item) &&
    (watched.snapshot === undefined || watched.snapshot === snapshotOf(item));

  return open ?? (kept ? watched : null) ?? null;
}

export function effectiveCi(
  item: SnapshotCi,
  fold: PullRequestFold | null,
): EffectiveCi {
  if (fold) {
    const { failed, cancelled } = fold.counts;

    return {
      status: fold.ci,
      counts: fold.counts,
      awaiting: fold.awaiting,
      queuedOnly: foldQueuedOnly(fold),
      // A held run beside a job that failed or was cancelled is still a
      // failure, as the server reads it.
      failing:
        fold.ci === 'failure' &&
        (!fold.awaiting || failed > 0 || cancelled > 0),
      reportsQueued: fold.reportsQueued,
      live: true,
    };
  }

  const ci = item.ci ?? '';
  const queuedOnly = item.queuedOnly === true;

  return {
    status: ci,
    counts: item.checks as CheckCounts | undefined,
    awaiting: parseRunAwaitingApproval(item.runAwaitingApproval) === 'waiting',
    queuedOnly,
    // The server's own answer where it gives one, else the raw state of a
    // server that predates it (#1946).
    failing: item.failingCi ?? ci === 'failure',
    reportsQueued: queuedOnly,
    live: false,
  };
}
