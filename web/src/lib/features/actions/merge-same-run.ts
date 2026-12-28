// The run behind a group's Merge (#6208): one merge at a time, past a refusal,
// and no further once a forge says it is rate limiting.
import type { MergeOutcome } from './merge-run.js';

export type RunStatus =
  | 'waiting'
  | 'merging'
  | 'merged'
  | 'queued'
  | 'refused'
  | 'head-moved'
  | 'skipped'
  | 'not-attempted';

/** How one member's turn ended. A skipped one was not sent: it no longer is
 * what the dialog showed. */
export type MemberOutcome = MergeOutcome | { kind: 'skipped'; reason: string };

/** A group member as the dialog lists it. */
export type MergeSameRow = {
  key: string;
  repo: string;
  number: number;
  /** The commit the page shows: what a merge of it must still be. */
  head: string;
  /** Why it can't be merged, or null when it can. */
  blocker: string | null;
};

export type RunResult = {
  statuses: RunStatus[];
  /** Set when a rate limit stopped the run. */
  rateLimit?: { resetsAt?: string };
};

function statusOf(outcome: MemberOutcome): RunStatus {
  if (outcome.kind !== 'refused') return outcome.kind;
  return outcome.code === 'head_moved' ? 'head-moved' : 'refused';
}

export async function mergeSame<T>(
  rows: readonly T[],
  merge: (row: T) => Promise<MemberOutcome>,
  report: (statuses: RunStatus[]) => void,
): Promise<RunResult> {
  const statuses: RunStatus[] = rows.map(() => 'waiting');
  const set = (at: number, status: RunStatus) => {
    statuses[at] = status;
    report([...statuses]);
  };
  for (const [at, row] of rows.entries()) {
    set(at, 'merging');
    const outcome = await merge(row);
    if (outcome.kind === 'refused' && outcome.code === 'rate_limited') {
      statuses.fill('not-attempted', at);
      report([...statuses]);
      return { statuses, rateLimit: { resetsAt: outcome.resetsAt } };
    }
    set(at, statusOf(outcome));
  }
  return { statuses };
}

/** The dialog's footer line. */
export function runSummary(statuses: readonly RunStatus[]): string {
  const count = (...of: RunStatus[]) =>
    statuses.filter((s) => of.includes(s)).length;
  return [
    [count('merged'), 'merged'],
    [count('queued'), 'queued'],
    [count('refused', 'head-moved'), 'refused'],
    [count('skipped'), 'skipped'],
    [count('not-attempted'), 'not attempted'],
    [count('waiting', 'merging'), 'to go'],
  ]
    .filter(([n], i) => n || i === 0)
    .map(([n, words]) => `${n} ${words}`)
    .join(', ');
}
