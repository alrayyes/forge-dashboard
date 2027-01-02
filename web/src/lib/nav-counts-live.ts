// The menu pills as the rows read right now (#5123). The server counts each
// snapshot (`navCounts`). A pull request whose live job list says something
// else about CI is moved from the number the snapshot put it in to the one its
// row now shows. The answer is always worked out from the server's numbers and
// never from an earlier answer, so a snapshot that catches up, or a row that
// is let go of, can't count a pull request twice. No DOM here.

import { stillGoing } from './check-counts';
import type { Retyped } from './data/api.js';
import { type EffectiveCi, effectiveCi, standingFold } from './effective-ci';
import type { NavCount, NavCounts } from './nav-counts.svelte';
import type { PullRequestFold } from './pr-fold';
import { pullRequestKey } from './pr-row-watch';
import { hasFinished } from './ui/ci-pill-model';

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
    // What the snapshot's jobs said, which a fold kept over it is compared with.
    checks?: unknown;
    draft: boolean;
    hidden?: boolean;
    // Failing, and not only because a run waits for approval.
    failingCi?: boolean;
    // Pending with every unfinished check waiting for a runner.
    queuedOnly?: boolean;
    outOfDate?: boolean;
    // Whether the snapshot counted it in its page's behindBase (#4656).
    navBehind?: boolean;
    // The same for inConflict, which keeps it out of behindBase (#9407).
    navConflict?: boolean;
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
function stateOf(read: EffectiveCi): State {
  switch (read.status) {
    case 'pending':
      return read.queuedOnly ? 'queued' : 'running';
    case 'failure':
      return read.failing ? 'failed' : 'awaitingApproval';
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

function pageOf(kind: string | undefined): Page {
  if (kind === 'release') return 'releases';
  if (kind === 'dependency') return 'bots';

  return 'pullRequests';
}

// Whether a failed pipeline still has a check going, the fact the server adds
// up as failedRunning (#8599).
function failedAndGoing(read: EffectiveCi): boolean {
  return stateOf(read) === 'failed' && stillGoing(read.counts);
}

// Whether a queued pipeline has a check already passed, the fact the server
// adds up as queuedStarted (#9047).
function queuedAndStarted(read: EffectiveCi): boolean {
  return stateOf(read) === 'queued' && hasFinished(read.counts);
}

// A fact beside the parts, left out at zero.
function addFact(
  count: NavCount,
  key: 'failedRunning' | 'queuedStarted',
  n: number,
): void {
  const sum = (count[key] ?? 0) + n;
  if (sum > 0) count[key] = sum;
  else delete count[key];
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
  // failing (#4656): only a move into or out of failing changes it. One in
  // conflict is never behind (#9407).
  const was = pr.navBehind === true;
  const is =
    pr.outOfDate === true && pr.navConflict !== true && to !== 'failed';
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
    // The server counts neither a draft nor a hidden pull request.
    if (pr.draft || pr.hidden) continue;
    // The fold the row stands on, so a count never moves for jobs the row
    // has already given up for a newer snapshot.
    const fold = standingFold(pr, null, live.get(pullRequestKey(pr)));
    if (!fold) continue;

    const before = effectiveCi(pr, null);
    const after = effectiveCi(pr, fold);
    const from = stateOf(before);
    const to = stateOf(after);
    const going =
      Number(failedAndGoing(after)) - Number(failedAndGoing(before));
    const started =
      Number(queuedAndStarted(after)) - Number(queuedAndStarted(before));
    if (from === to && going === 0 && started === 0) continue;

    const page = pageOf(pr.kind);
    const count = moved[page] ?? { ...counts[page] };
    moved[page] = count;
    if (from !== to) move(count, pr, from, to);
    addFact(count, 'failedRunning', going);
    addFact(count, 'queuedStarted', started);
  }

  return Object.keys(moved).length === 0 ? counts : { ...counts, ...moved };
}
