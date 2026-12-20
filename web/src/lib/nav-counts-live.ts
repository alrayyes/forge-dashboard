// The menu pills as the rows read right now (#5123). The server counts each
// snapshot (`navCounts`). A pull request whose live job list says something
// else about CI is moved from the number the snapshot put it in to the one its
// row now shows. The answer is always worked out from the server's numbers and
// never from an earlier answer, so a snapshot that catches up, or a row that
// is let go of, can't count a pull request twice. No DOM here.

import type { Retyped } from './data/api.js';
import type { NavCount, NavCounts } from './nav-counts.svelte';
import { outrunBySnapshot, type PullRequestFold } from './pr-fold';
import { pullRequestKey } from './pr-row-watch';
import { isQueuedRun } from './ui/ci-pill-model';

// The facts the snapshot sends about a pull request that say where it was
// counted.
export type CountedPullRequest = Retyped<
  'PullRequest',
  {
    forge: string;
    repo: string;
    number: number;
    kind?: string;
    ci: string;
    draft: boolean;
    hidden?: boolean;
    // Failing, and not only because a run waits for approval.
    failingCi?: boolean;
    // Pending with every check waiting for a runner.
    queuedOnly?: boolean;
    outOfDate?: boolean;
    // Whether the snapshot counted it in its page's behindBase (#4656).
    navBehind?: boolean;
  }
>;

type Page = 'pullRequests' | 'releases' | 'bots';
type State =
  | 'running'
  | 'queued'
  | 'failed'
  | 'passed'
  | 'cancelled'
  | 'noChecks'
  | 'awaitingApproval'
  | null;

// A run held for approval has not failed: it is a part of its own (#4656).
function stateOf(ci: string, failing: boolean, queued: boolean): State {
  switch (ci) {
    case 'pending':
      return queued ? 'queued' : 'running';
    case 'failure':
      return failing ? 'failed' : 'awaitingApproval';
    case 'success':
      return 'passed';
    case 'cancelled':
      return 'cancelled';
    case 'none':
      return 'noChecks';
    default:
      return null;
  }
}

// The server's queuedOnly, which the Running and Queued filters read. It is
// stricter than the row's CI pill: a check held, ungradable or never reported
// beside a queued one keeps the run running (#7306).
function isLiveQueuedOnly(fold: PullRequestFold): boolean {
  const { held, unknown, unreported } = fold.counts;

  return (
    !fold.awaiting &&
    !held &&
    !unknown &&
    !unreported &&
    isQueuedRun(fold.reportsQueued, fold.counts)
  );
}

function pageOf(kind: string | undefined): Page {
  if (kind === 'release') return 'releases';
  if (kind === 'dependency') return 'bots';

  return 'pullRequests';
}

// Moves one pull request from the number its snapshot state counted it in to
// the one its row shows.
function move(
  count: NavCount,
  pr: CountedPullRequest,
  from: State,
  to: State,
): void {
  if (from) count[from] = (count[from] ?? 0) - 1;
  if (to) count[to] = (count[to] ?? 0) + 1;

  // Behind is the rule the server sent as navBehind with CI that isn't
  // failing (#4656): only a move into or out of failing changes it.
  const was = pr.navBehind === true;
  const is = pr.outOfDate === true && to !== 'failed';
  count.behindBase = (count.behindBase ?? 0) + Number(is) - Number(was);
}

export function applyLiveCi(
  counts: NavCounts | null,
  pullRequests: readonly CountedPullRequest[],
  live: ReadonlyMap<string, PullRequestFold>,
): NavCounts | null {
  if (!counts || live.size === 0) return counts;

  const moved: Partial<Record<Page, NavCount>> = {};
  for (const pr of pullRequests) {
    const fold = live.get(pullRequestKey(pr));
    // The server counts neither a draft nor a hidden pull request.
    if (!fold || pr.draft || pr.hidden) continue;
    // The row reads the snapshot then, so it is already counted right.
    if (outrunBySnapshot(fold, pr)) continue;

    const from = stateOf(pr.ci, pr.failingCi === true, pr.queuedOnly === true);
    // A held run beside a job that failed or was cancelled is still a failure,
    // as the server reads it.
    const to = stateOf(
      fold.ci,
      !fold.awaiting || fold.counts.failed > 0 || fold.counts.cancelled > 0,
      isLiveQueuedOnly(fold),
    );
    if (from === to) continue;

    const page = pageOf(pr.kind);
    const count = moved[page] ?? { ...counts[page] };
    moved[page] = count;
    move(count, pr, from, to);
  }

  return Object.keys(moved).length === 0 ? counts : { ...counts, ...moved };
}
