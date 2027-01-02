// Folds the jobs a pull request's pipeline dialog lists into the pill its row
// draws, so the row and the dialog cannot disagree while the dialog is open.
// It sits on foldBranch's grading of each job and only maps the result onto
// what a pull request's pill says: pending, failure, success or cancelled, the
// counts, and a held job as a flag of its own. No DOM here.

import type { BranchCounts } from './check-counts';
import type { RunFacts } from './check-feed';
import { foldBranch } from './check-fold';
import { type Check, checkState } from './data/pipeline-checks';

// The server's answer to whether a run on the head commit waits for approval:
// waiting, not_waiting or unknown. The page asks no forge's name for it.
export type RunAwaitingApproval = 'waiting' | 'not_waiting' | 'unknown';

// The one place a wire value becomes an answer. A token this page doesn't know
// reads as unknown: neither waiting nor approved.
export function parseRunAwaitingApproval(raw: unknown): RunAwaitingApproval {
  return raw === 'waiting' || raw === 'not_waiting' ? raw : 'unknown';
}

export type PullRequestFold = {
  ci: 'pending' | 'failure' | 'success' | 'cancelled';
  // Set for any held run where the server says waiting. Never for not_waiting or unknown.
  awaiting: boolean;
  // Every job is in exactly one count, cancelled and held ones included, so
  // the counts add up to the jobs the dialog lists (#4064).
  counts: BranchCounts & { notStarted: number };
  // foldBranch's: a job that can still start is queued.
  reportsQueued?: boolean;
  // Set on a fold kept after its dialog closed: the snapshot's pill it was
  // kept over (snapshotOf). A row reads the fold only while its own snapshot
  // still says that, so a newer snapshot wins over a kept one (#7713).
  snapshot?: string;
  // Set on a watched row's fold: the snapshot's ci when its jobs arrived.
  snapshotCi?: string;
};

// A watched row's fold, stamped with what the snapshot said when its jobs
// arrived, which outrunBySnapshot compares with.
export function readOver(
  fold: PullRequestFold,
  item: { ci?: string } | undefined,
): PullRequestFold {
  return { ...fold, snapshotCi: item?.ci };
}

// What a row's snapshot says about its pipeline, as one string.
export function snapshotOf(item: { ci?: string; checks?: unknown }): string {
  return `${item.ci ?? ''}|${JSON.stringify(item.checks ?? null)}`;
}

// Whether the snapshot has passed since these jobs were read. The server sends
// the row's new verdict before it lists the jobs again, so an unfinished list
// from before it is the older of the two (#8087). One read after it stands, a
// queued rerun for one.
export function outrunBySnapshot(
  fold: PullRequestFold,
  item: { ci?: string },
): boolean {
  return (
    fold.ci === 'pending' &&
    item.ci === 'success' &&
    fold.snapshotCi !== undefined &&
    fold.snapshotCi !== 'success'
  );
}

// Returns null where there is nothing to fold: no jobs. A row given null keeps
// the pill the server sent.
//
// A run that was only cancelled reads as cancelled, the branch fold's reading
// and the word the dialog uses. Both servers send cancelled for it too, though
// neither forge's own status says so: GitHub's rollup calls it a failure, and
// Forgejo records a cancelled job as a failure status.
//
// A job held for approval is read as the server's runAwaitingApproval says:
// - waiting: the forge's rollup counts a held run as a failure, so the pill is
//   failure whatever runs beside it, and awaiting is set for any held run, a
//   real failure beside it included.
// - not_waiting or unknown: a held job is a pending one, and the row says neither that
//   it waits nor that it was approved.
//
// A queued job of a run the forge says has failed is not waiting: Forgejo
// leaves a job whose needs failed blocked in the finished run and reports it
// as pending, and nothing will start it. It is counted as not started, apart
// from the waiting ones, so the counts add up to the jobs the dialog lists.
// `runs` are the run facts that came with the jobs. A rerun is another
// attempt, so its queued jobs still wait.
//
// Left to the server: failingOnlyForApproval, which quick filters and
// auto-merge status read from the snapshot while this pill is live.
export function foldPullRequest(
  runAwaitingApproval: RunAwaitingApproval,
  checks: readonly Check[],
  runs: readonly RunFacts[] = [],
): PullRequestFold | null {
  const { live, blocked } = splitBlocked(checks, runs);
  const { status, counts: tally, reportsQueued } = foldBranch(live);
  const counts = { ...tally, notStarted: blocked };
  const held = checks.some((c) => checkState(c) === 'awaiting_approval');

  if (runAwaitingApproval === 'waiting' && held) {
    return { ci: 'failure', awaiting: true, counts, reportsQueued };
  }

  switch (status) {
    case 'failed':
      return { ci: 'failure', awaiting: false, counts, reportsQueued };
    case 'running':
    case 'awaiting_approval':
    case 'unknown':
      // A pull request has no status of its own for it: it reads pending.
      return { ci: 'pending', awaiting: false, counts, reportsQueued };
    case 'passed':
      return { ci: 'success', awaiting: false, counts };
    case 'cancelled':
      return { ci: 'cancelled', awaiting: false, counts };
    default:
      return null;
  }
}

// The jobs that can still change, and how many queued ones of a failed run
// nothing will start. The second are counted apart, not folded.
function splitBlocked(
  checks: readonly Check[],
  runs: readonly RunFacts[],
): { live: readonly Check[]; blocked: number } {
  const failed = runs.filter(
    (r) =>
      checkState({ status: r.status ?? '', conclusion: r.conclusion }) ===
      'failure',
  );
  if (failed.length === 0) return { live: checks, blocked: 0 };

  const live = checks.filter(
    (c) =>
      checkState(c) !== 'queued' ||
      !failed.some(
        (r) =>
          r.runId !== undefined &&
          r.runId === c.runId &&
          r.runAttempt === c.runAttempt,
      ),
  );

  return { live, blocked: checks.length - live.length };
}
