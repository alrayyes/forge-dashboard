import type { Component } from 'svelte';
import type { Retyped, Schema } from './data/api.js';
import { setLiveFolds as holdLiveFolds, liveFolds } from './live-folds';
import type { MainBranch } from './main-branches';
import {
  clearNavCountsHint,
  readNavCountsHint,
  writeNavCountsHint,
} from './nav-counts-hint';
import { applyLiveCi, type CountedPullRequest } from './nav-counts-live';
import { nextNavCounts } from './nav-counts-next';
import type { PullRequestFold } from './pr-fold';

// The numbers each nav item shows (#1315): how many items its page lists and
// how many of them are failing. The server counts all but Branches
// (`countsByKind` on /api/v1/dashboard, from the same filtered lists the pages
// show) by kind of pull request, and the page says which item shows which kind;
// Branches is counted here from the main branch rows the snapshot carries, by
// the function the Main branches page uses. This holds the latest answer. The
// dashboard views set it from each snapshot, and the layout asks once on pages
// that load none. null until it is known, so an item shows no number rather
// than a misleading 0. Between snapshots, a pull request whose row reads its
// live jobs is counted the way the row shows it (#5123, nav-counts-live.ts).

// running, passed and cancelled come with the pages that have CI (#1439,
// #1458, #3958, #3967): Branches, Pull requests, Bots and Releases. A branch
// with no pipeline or a pull request with no checks has its own neutral count
// (#3241). Issues carries none of them. Branches also carries `none` (#1531),
// the ones with no pipeline, so its seven parts (failed, passed, cancelled,
// running, queued, awaiting approval, none) add up to the total. The other pages
// carry `noChecks` instead of `none`, plus `awaitingApproval`, so their seven
// parts (failed, passed, cancelled, running, queued, awaiting approval, no
// checks)
// add up too. `behindBase` and `inConflict` are facts about the same pull
// requests, not parts (#4656).
/** How a page's tabs draw and say a count: the layout's menu pill. */
export type TabCountDraw = {
  Pills: Component<{ count: NavCount | null; bare?: boolean }>;
  viewTabName: (name: string, count: NavCount | null) => string;
};

export type NavCount = Retyped<'NavIssueCount', { total: number }> &
  Retyped<
    'NavPullRequestCount',
    {
      total: number;
      failed: number;
      // Of the failed ones, how many still have a check going (#8599).
      failedRunning?: number;
      running?: number;
      queued?: number;
      // Of the queued ones, how many have a check already passed (#9047).
      queuedStarted?: number;
      passed?: number;
      cancelled?: number;
      noChecks?: number;
      // Facts beside the parts, not parts of the total (#4656): pull requests
      // behind their base, and in conflict with it.
      behindBase?: number;
      inConflict?: number;
    }
  > & {
    // Branches only, which the page counts itself.
    none?: number;
    // Branches only: open leaked secrets, a fact beside the parts like the
    // markers above (#8044). Never part of the total.
    leakedSecrets?: number;
    awaitingApproval?: number;
    unknown?: number;
    // The Scheduled runs tab of the Branches page only (#9375).
    missed?: number;
    turnedOff?: number;
  };

// One per nav item, so these are the web app's own names.
export type NavCounts = Retyped<
  'NavCounts',
  {
    pullRequests: NavCount;
    issues: NavCount;
    releases: NavCount;
    bots: NavCount;
  }
> & {
  branches: NavCount;
  // The open milestones (#8441), a total with no parts. Absent while the server
  // has no number to give.
  milestones?: NavCount;
  // What needs the account (#8875), the number on the bell. Absent until the
  // server has read every list once.
  needsYou?: Schema<'NeedsYouCount'>;
};

// What the server counts: Issues has a total only, and Branches is not here,
// since the page counts the main branch rows the snapshot carries.
export type ServerCounts = Schema<'CountsByKind'>;

export const navCounts = $state<{ value: NavCounts | null }>({ value: null });

// The server's last numbers and the pull requests they were counted from, kept
// together so a live reading is only ever compared with the snapshot that put
// the pull request in its number.
let counted: NavCounts | null = null;
let countedFrom: readonly CountedPullRequest[] = [];

// Open leaked secrets (#8044, #8321): the snapshot carries the count on
// Branches (nextNavCounts), so no page asks for it. The Branches page reads its
// own list for the card and says that count here while it is open, so the key
// and the card never disagree; null once the page is left.
let pageLeaked: number | null = null;

export function setLeakedSecrets(n: number | null) {
  if (n === pageLeaked) return;
  pageLeaked = n;
  publish();
}

function publish() {
  const live = applyLiveCi(counted, countedFrom, liveFolds());
  if (!live) {
    navCounts.value = live;
    return;
  }
  const leaked = pageLeaked ?? live.branches.leakedSecrets ?? 0;
  const { leakedSecrets: _kept, ...rest } = live.branches;
  navCounts.value = {
    ...live,
    branches:
      leaked > 0 && !sessionEnded ? { ...rest, leakedSecrets: leaked } : rest,
  };
}

// Every page is a full page load, so the counts start null on each one. The
// server's last numbers are kept in this tab (nav-counts-hint.ts) and drawn
// before the first snapshot lands, which then replaces them. Seeded on mount,
// not on import: the static build renders with no counts, and drawing them
// during hydration would not match it. An answer already in wins.
export function seedNavCounts() {
  sessionEnded = false;
  if (counted !== null) return;
  const hint = readNavCountsHint();
  if (!hint) return;
  counted = hint;
  publish();
}

// The session is gone (a 401) or the visitor has none: no count is theirs to
// see, so neither the live ones nor the kept ones stay.
export function clearNavCounts() {
  counted = null;
  countedFrom = [];
  clearNavCountsHint();
  publish();
}

// Set once the server said the session is gone. A read that was already in
// flight can still answer after that, and writing its counts would leave them
// in the tab for the next visitor. A session that checks out good again (the
// seed) lifts it.
let sessionEnded = false;

export function endNavCountsSession() {
  sessionEnded = true;
  clearNavCounts();
}

// What the pills last drew from the server is what the next page starts with.
// null (the first refresh running, or an answer with no counts) forgets it.
function remember() {
  writeNavCountsHint(counted);
}

// The page that reads live job lists says what they fold to, all of them each
// time, and an empty map once it reads none.
export function setLiveFolds(folds: ReadonlyMap<string, PullRequestFold>) {
  holdLiveFolds(folds);
  publish();
}

export function setNavCounts(
  raw: ServerCounts | undefined | null,
  firstRefreshDone: boolean | undefined | null,
  branchRows: readonly MainBranch[] | undefined,
  keepPageBranches = false,
  pullRequests: readonly CountedPullRequest[] = [],
) {
  if (sessionEnded) return;
  if (raw) countedFrom = pullRequests;
  counted = nextNavCounts(
    counted,
    raw,
    firstRefreshDone,
    branchRows,
    keepPageBranches ? pageBranches : null,
  );
  remember();
  publish();
}

// The Branches page reads its own list, which can be a poll newer than the
// layout's last read of the snapshot. It hands the pill its counts so the two
// never disagree, and the layout keeps them (setNavCounts' keepPageBranches)
// until the page is left.
let pageBranches: NavCount | null = null;

export function setBranchNavCount(branches: NavCount | null) {
  pageBranches = branches;
  if (branches && counted && !sessionEnded) {
    // The page counts the rows; the key is the snapshot's.
    const leaked = counted.branches.leakedSecrets;
    counted = {
      ...counted,
      branches: leaked ? { ...branches, leakedSecrets: leaked } : branches,
    };
    remember();
    publish();
  }
}
