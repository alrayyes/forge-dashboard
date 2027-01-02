// What the Main branches page (#1224) knows about GET /api/v1/main-branches:
// the row shape, the local filter, and the small formatters. No DOM here, so
// the page component stays the one place that touches elements.

import { authorParts } from '#lib/data/activity.js';
import { choiceGroup } from '#lib/data/shared-choice.js';
import { type CheckCounts, stillGoing } from './check-counts';
import { STREAM_SUBJECT_CAP, type Subject } from './check-feed';
import { foldNewestRuns } from './check-fold';
import type { Retyped, Schema } from './data/api.js';
import type { ForgeHealthEntry } from './data/forge-lock';
import {
  advisoryFactsOf,
  advisorySourceLabelOf,
  forgeIds,
  forgeLabelOf,
  isKnownForge,
  ownOf,
  setOwn,
} from './data/forges';
import type { Check } from './data/pipeline-checks';
import { rowClaim } from './data/row-claim';
import {
  AGE_RANGES,
  authorChoices,
  minutesAgo,
  sharedRange,
} from './features/filters/index.js';
import {
  joinLabels,
  type PickChoice,
  parsePick,
  repoName,
} from './label-filter';
import type { NavCount } from './nav-counts.svelte';
import {
  type CiPillModel,
  ciPillModel,
  hasFinished,
  isQueuedRun,
  isRechecking,
} from './ui/ci-pill-model';
import { type Range, textMarks } from './ui/search-marks.js';

// The response's shapes, from api/openapi.yaml, which describes the fields.
export type MainBranchStatus = Schema<'MainBranchStatus'>;
type MainBranchCommit = Schema<'MainBranchCommit'>;
type MainBranchRelease = Schema<'MainBranchRelease'>;

// From api/openapi.yaml, which describes each field. `unknown` is no answer,
// never zero.
type AdvisorySeverity = Schema<'AdvisorySeverity'>;
export type AdvisoryReason = Schema<'AdvisoryReason'>;
export type Advisories = Schema<'Advisories'>;

// A run takes the page's own check type, and a row below its count type.
export type MainBranchRun = Omit<Schema<'MainBranchRun'>, 'checks'> &
  Retyped<
    'MainBranchRun',
    {
      checks: Check[];
    }
  >;
// `forge` is left open where the contract lists its names: the page asks the
// forge registry about a name and says something neutral for one it lacks.
export type MainBranch = Omit<
  Schema<'MainBranch'>,
  'forge' | 'checks' | 'runs'
> &
  Retyped<
    'MainBranch',
    {
      forge: string;
      checks: CheckCounts;
      runs?: MainBranchRun[];
    }
  > & {
    // Not on the wire: set by the page when it folds the row's job list.
    reportsQueued?: boolean;
    // Not on the wire: the package types its release published, set by the
    // page once it has read the packages (withPackageTypes).
    packageTypes?: string[];
    // Not on the wire: the row's open alerts that aren't advisories, set by the
    // page (withAlerts). leakedSecrets is absent until they are read.
    leakedSecrets?: number;
    otherAlerts?: number;
    // Set while one of the alert lists is unread.
    alertsUnread?: boolean;
  };

// The count of a status keeps its own name, but awaiting_approval is
// awaitingApproval on the wire, like every other field.
export type MainBranchCounts = Record<
  | Exclude<MainBranchStatus, 'awaiting_approval'>
  | 'awaitingApproval'
  | 'queued'
  | 'total',
  number
> & {
  // Of the failed rows, how many still have a check going (#8599). Absent
  // for none.
  failedRunning?: number;
  // Of the queued, how many have a check already passed (#9047). Left out at
  // none.
  queuedStarted?: number;
};

// The status a row is filed under by the filter and the chips: running, except
// that a row the server says only waits for a runner is queued. The page holds
// no copy of that rule, it reads queuedOnly.
function filedStatus(
  b: Pick<MainBranch, 'status' | 'queuedOnly'>,
): MainBranchStatus | 'queued' {
  return b.status === 'running' && b.queuedOnly === true ? 'queued' : b.status;
}

// Whether a row's pill may say Queued. A folded job list says so itself
// (reportsQueued); until one is held the server's queuedOnly stands, so a pill
// the moment after a merge doesn't read Running and then flip to Queued (#7667).
export function pillReportsQueued(
  b: Pick<MainBranch, 'reportsQueued' | 'queuedOnly'>,
): boolean {
  return b.reportsQueued ?? b.queuedOnly === true;
}

// The tally of the rows the page holds. The server sends rows and no counts, so
// the chips and the nav pill both read this one function. A status the page
// does not know counts as having no pipeline.
export function countMainBranches(
  rows: readonly (Pick<MainBranch, 'status' | 'queuedOnly'> &
    Partial<Pick<MainBranch, 'checks'>>)[],
): MainBranchCounts {
  const counts: MainBranchCounts = {
    failed: 0,
    passed: 0,
    running: 0,
    cancelled: 0,
    awaitingApproval: 0,
    queued: 0,
    unknown: 0,
    none: 0,
    total: rows.length,
  };
  for (const row of rows) {
    const status = filedStatus(row);
    if (status === 'failed' && stillGoing(row.checks)) {
      counts.failedRunning = (counts.failedRunning ?? 0) + 1;
    }
    if (status === 'queued' && hasFinished(row.checks)) {
      counts.queuedStarted = (counts.queuedStarted ?? 0) + 1;
    }
    switch (status) {
      case 'failed':
      case 'passed':
      case 'running':
      case 'queued':
      case 'cancelled':
      case 'unknown':
        counts[status]++;
        break;
      case 'awaiting_approval':
        counts.awaitingApproval++;
        break;
      default:
        counts.none++;
    }
  }
  return counts;
}

// What a status pill shows: its status's count, or all of them.
export function statusCount(counts: MainBranchCounts, key: StatusPill): number {
  if (key === 'all') return counts.total;
  if (key === 'awaiting_approval') return counts.awaitingApproval;
  return counts[key];
}

// The Branches nav pill's numbers from the page's own counts, so the pill and
// the chips are one tally however their two reads fall.
export function branchNavCount(counts: MainBranchCounts): NavCount {
  return {
    total: counts.total,
    failed: counts.failed,
    ...(counts.failedRunning && { failedRunning: counts.failedRunning }),
    ...(counts.queuedStarted && { queuedStarted: counts.queuedStarted }),
    running: counts.running,
    queued: counts.queued,
    passed: counts.passed,
    cancelled: counts.cancelled,
    none: counts.none,
    awaitingApproval: counts.awaitingApproval,
    unknown: counts.unknown,
  };
}

// A row carried over from an earlier refresh. The server sends the time and
// nothing else, so there is one fact and no second field to disagree.
export function isStale(b: Pick<MainBranch, 'staleSince'>): boolean {
  return mainBranchClaim(b).state === 'carried_over';
}

// What a main branch row may claim: the same rowClaim a pull request row asks,
// given the row's own since-time, so its reason reads the same (#3993).
export function mainBranchClaim(
  b: Pick<MainBranch, 'staleSince'>,
  since?: string,
) {
  return rowClaim({
    kind: 'state',
    lock: null,
    staleSince: b.staleSince,
    since,
  });
}

// What the list can be ordered by (#6162).
export type MainSort = 'commit' | 'status' | 'repo';

export const MAIN_SORT_OPTIONS: readonly { value: MainSort; label: string }[] =
  [
    { value: 'commit', label: 'Sorted by Latest commit' },
    { value: 'status', label: 'Sorted by Status' },
    { value: 'repo', label: 'Sorted by Repository' },
  ];

// A saved sort, or the default for none and for one this page does not know.
export const mainSortFrom = (saved: string | undefined): MainSort =>
  MAIN_SORT_OPTIONS.find((o) => o.value === saved)?.value ?? 'commit';

// Worst first, then what is under way or waiting, then what is over.
const STATUS_ORDER: readonly (MainBranchStatus | 'queued')[] = [
  'failed',
  'running',
  'queued',
  'awaiting_approval',
  'cancelled',
  'unknown',
  'passed',
  'none',
];

// A status the page does not know sorts with having no pipeline, as it counts.
const statusRank = (b: MainBranch): number => {
  const rank = STATUS_ORDER.indexOf(filedStatus(b));
  return rank < 0 ? STATUS_ORDER.length - 1 : rank;
};

const committed = (b: MainBranch): number | null => {
  const t = Date.parse(b.commit?.committedAt ?? '');
  return Number.isNaN(t) ? null : t;
};
const compare = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);

// Newest commit first. A row with no readable commit time goes after every
// dated one. Ties and undated rows go by full name, then forge.
function byCommit(a: MainBranch, b: MainBranch): number {
  const ta = committed(a);
  const tb = committed(b);
  if (ta !== null && tb === null) return -1;
  if (ta === null && tb !== null) return 1;
  if (ta !== null && tb !== null && ta !== tb) return tb - ta;
  return compare(a.fullName, b.fullName) || compare(a.forge, b.forge);
}

const byName = (a: MainBranch, b: MainBranch) =>
  compare(a.fullName.toLowerCase(), b.fullName.toLowerCase()) ||
  compare(a.forge, b.forge);

const ORDERS: Record<MainSort, (a: MainBranch, b: MainBranch) => number> = {
  commit: byCommit,
  status: (a, b) => statusRank(a) - statusRank(b) || byCommit(a, b),
  repo: byName,
};

// The rows in the order asked for, latest commit first by default. The server
// sends rows unordered; this is the one place the page orders them. Returns a
// new array.
export function sortMainBranches(
  rows: readonly MainBranch[],
  by: MainSort = 'commit',
): MainBranch[] {
  return rows.toSorted(ORDERS[by]);
}

// One page of the rows. A page past the end is the last one, and no rows at all
// is still one page.
export function pageOfRows<T>(rows: readonly T[], page: number, size: number) {
  const pages = Math.max(1, Math.ceil(rows.length / size));
  const shown = Math.min(page, pages);
  return {
    page: shown,
    pages,
    rows: rows.slice((shown - 1) * size, shown * size),
  };
}

export type MainBranches = Omit<Schema<'MainBranches'>, 'forges' | 'branches'> &
  Retyped<
    'MainBranches',
    {
      // The part of each entry the lock logic reads.
      forges: ForgeHealthEntry[];
      branches: MainBranch[];
    }
  >;

// Whether next may replace current. A read that was slow can answer after a
// newer stream message; the older rows then stay out. A time that can't be
// read counts for the newer page, so nothing is dropped over it.
export function supersedes(
  next: MainBranches,
  current: MainBranches | null,
): boolean {
  if (!current) return true;
  const a = Date.parse(next.generatedAt);
  const b = Date.parse(current.generatedAt);
  return Number.isNaN(a) || Number.isNaN(b) || a >= b;
}

export type StatusPill = 'all' | MainBranchStatus | 'queued';
export type ForgeFilter = string;

// Any row, only rows with a leaked secret, only rows with an open alert of any
// kind, only rows known to have none, or only rows with no answer. Unknown is
// its own choice and never zero. Saved as `advisories`, its name from before
// the other kinds.
export type AdvisoryFilter = 'all' | 'leaked' | 'has' | 'none' | 'unknown';

// Any row, or only rows with merged work that no release holds (#8046).
export type ReleaseFilter = 'all' | 'unreleased' | 'failed';

export type MainBranchFilter = {
  status: StatusPill;
  forge: ForgeFilter;
  advisories: AdvisoryFilter;
  release: ReleaseFilter;
  query: string;
  // The picked authors, forge-qualified, one per line (label-filter.ts), and
  // the most minutes since the newest commit. Empty is any (#6163).
  author: string;
  committed: string;
  // A package type the release published, 'none' for no package, or 'all'
  // (#8484).
  package: string;
  // 'you' keeps the rows with the "Needs you" mark (#8877).
  needs: NeedsFilter;
};

export type NeedsFilter = 'all' | 'you';

export const DEFAULT_FILTER: MainBranchFilter = {
  status: 'all',
  forge: 'all',
  advisories: 'all',
  release: 'all',
  query: '',
  author: '',
  committed: '',
  package: 'all',
  needs: 'all',
};

export const STATUS_LABEL: Record<MainBranchStatus, string> = {
  failed: 'Failed',
  running: 'Running',
  passed: 'Passed',
  cancelled: 'Cancelled',
  awaiting_approval: 'Waiting for approval',
  unknown: 'Unknown',
  none: 'No pipeline',
};

// The CI slot draws a running branch as a state and a failed or passed one
// as an outcome, with the pull request row's classes and glyphs (#1563). A
// branch with no pipeline is neither, so it has no entry.
const CI_SLOT: Partial<
  Record<MainBranchStatus, { cls: string; glyphs: string }>
> = {
  failed: { cls: 'failure', glyphs: 'failure' },
  running: { cls: 'pending', glyphs: 'running' },
  passed: { cls: 'success', glyphs: 'success' },
  cancelled: { cls: 'cancelled', glyphs: 'cancelled' },
  // The pull request row's held run: the failure pill recoloured to the warning
  // pair by .awaiting, with the pause glyph (#1280).
  awaiting_approval: { cls: 'failure awaiting', glyphs: 'awaiting_approval' },
  // A job nobody can grade: the neutral pair and the question glyph the
  // pipeline panel uses for it, never a pass or a failure (#4063).
  unknown: { cls: 'unknown', glyphs: 'unknown' },
};

// The statuses whose pill says how far the pipeline got (#2074): one that ran,
// failed, passed or still going. A cancelled or held one has its own word.
const SEGMENTED_STATUSES: ReadonlySet<MainBranchStatus> = new Set([
  'failed',
  'running',
  'passed',
  'unknown',
]);

// What a row's CI pill says. While the pipeline dialog holds a job list for the
// row, the pill folds that same list, so the two cannot disagree about a rerun
// the snapshot has not caught up with. With no list (no dialog open, or none
// came yet) the snapshot's own status and counts stand (the page has folded its
// runs into them already, see withSnapshotRuns).
export type BranchPill = {
  status: MainBranchStatus;
  counts: CheckCounts;
  reportsQueued?: boolean;
};

// What a row reads from one job list: the pill, and with it the names of the
// failed jobs, so the Failing: line reads the same list.
export type BranchRead = BranchPill & { failing: string[] };

export function branchPill(
  row: Pick<
    MainBranch,
    | 'status'
    | 'checks'
    | 'failingJobs'
    | 'runs'
    | 'reportsQueued'
    | 'queuedOnly'
  >,
  live: readonly Check[] | null,
): BranchRead {
  if (!live || live.length === 0)
    return {
      status: row.status,
      counts: row.checks,
      failing: row.failingJobs,
      // A held list's word stands; else the server's fact, as the row reads it.
      reportsQueued:
        row.reportsQueued ?? (pillReportsQueued(row) ? true : undefined),
    };

  const { status, counts, failing, reportsQueued } = foldNewestRuns(
    live,
    row.runs,
  );

  return {
    status: keepApproval(row.status, status),
    counts,
    failing,
    reportsQueued,
  };
}

// GitHub can leave the job under deployment review out of the job list, so a
// server's "waiting for approval" outlives what the list folds to, unless a job
// failed (#9039).
const keepApproval = (
  server: MainBranchStatus,
  folded: MainBranchStatus,
): MainBranchStatus =>
  server === 'awaiting_approval' && folded !== 'failed' ? server : folded;

// The pill a branch row draws for what it reads, and the pipeline dialog's
// header for the jobs it lists, so the two say the same. Null for a branch with
// no pipeline: it draws a plain chip.
export function branchPillModel(
  pill: BranchPill,
  rechecking = false,
): CiPillModel | null {
  const slot = CI_SLOT[pill.status];
  if (!slot) return null;

  return ciPillModel({
    cls: slot.cls,
    glyph: slot.glyphs,
    // The short word fits the track; the whole phrase stays in the name, as on
    // the pull request rows.
    word: STATUS_LABEL[pill.status],
    awaiting: pill.status === 'awaiting_approval',
    counts: pill.counts,
    reportsQueued: pill.reportsQueued,
    segmented: SEGMENTED_STATUSES.has(pill.status),
    rechecking,
  });
}

type PillRow = Pick<
  MainBranch,
  'status' | 'checks' | 'failingJobs' | 'runs' | 'reportsQueued' | 'queuedOnly'
> &
  Retyped<'MainBranch', { rechecking?: unknown }>;

// The pill a Main branches row draws from the snapshot it holds.
export const branchRowModel = (row: PillRow): CiPillModel | null =>
  branchPillModel(
    {
      status: row.status,
      counts: row.checks,
      reportsQueued: pillReportsQueued(row),
    },
    isRechecking(row),
  );

// The pill the pipeline dialog's header draws for a row and the jobs it
// lists: the row's own marks (a re-read in flight) carry over.
export const branchDialogModel = (
  row: PillRow,
  checks: readonly Check[] | null,
): CiPillModel | null =>
  branchPillModel(branchPill(row, checks), isRechecking(row));

// A row's identity on the page: the open dialog says which row its jobs are.
export const branchKey = (b: Pick<MainBranch, 'forge' | 'fullName'>): string =>
  `${b.forge}:${b.fullName}`;

// The rows to watch for live jobs: the first rows shown, in the order the page
// shows them. One slot of the cap stays free for the pipeline dialog, which
// watches its own subject through the same stream. A row past the limit keeps
// the pill its snapshot runs fold to, or the refresh's, for a row with none.
export function rowsToWatch(
  shown: readonly Pick<MainBranch, 'forge' | 'fullName'>[],
  limit: number = STREAM_SUBJECT_CAP - 1,
): Subject[] {
  return shown
    .slice(0, Math.min(limit, STREAM_SUBJECT_CAP - 1))
    .map(({ forge, fullName }) => ({ kind: 'main_branch', forge, fullName }));
}

// A row's queuedOnly once a job list is folded into it: the answer its pill
// draws, so the filter, the chips and the menu pill file the row where the pill
// reads, whichever way the list moved from the server's answer.
const queuedByList = ({ status, counts, reportsQueued }: BranchPill) =>
  status === 'running' && isQueuedRun(reportsQueued, counts);

// The rows read from the run facts the snapshot carries: each row with runs
// takes the pill, counts and Failing: names from folding the jobs of all its
// runs, so no row waits for the stream (which watches only a few) to agree
// with its pipeline. A row with no runs (no run yet) keeps the refresh's own
// status and counts. So does a row with a run whose job list was cut short:
// folding a part of its jobs would read a failed or running run as
// passed, where the server refused to call it over.
export function withSnapshotRuns(rows: readonly MainBranch[]): MainBranch[] {
  return rows.map((row) => {
    if (row.runs?.some((run) => run.jobsTruncated)) return row;

    const jobs = row.runs?.flatMap((run) => run.checks) ?? [];
    if (jobs.length === 0) return row;

    const { status, counts, failing, reportsQueued } = foldNewestRuns(
      jobs,
      row.runs,
    );
    const kept = keepApproval(row.status, status);

    return {
      ...row,
      queuedOnly: queuedByList({ status: kept, counts, reportsQueued }),
      status: kept,
      checks: counts,
      failingJobs: failing,
      reportsQueued,
    };
  });
}

// The rows read from their live job lists, keyed by branchKey, so the pill, the
// chips, the filter, the nav count and the Failing: line all fold the one
// list. A row with no list is the refresh, untouched.
export function withLiveJobs(
  rows: readonly MainBranch[],
  live: ReadonlyMap<string, readonly Check[]>,
): MainBranch[] {
  return rows.map((row) => {
    const checks = live.get(branchKey(row));
    if (!checks?.length) return row;

    const { status, counts, failing, reportsQueued } = branchPill(row, checks);

    return {
      ...row,
      queuedOnly: queuedByList({ status, counts, reportsQueued }),
      status,
      checks: counts,
      failingJobs: failing,
      reportsQueued,
    };
  });
}

// What the search box matched in one part of a row: the filter above keeps a row
// by it, and the row marks with it (#8470).
export const searchMarks = (text: string, query: string): Range[] =>
  textMarks(text, query.trim());

export function isFiltered(filter: MainBranchFilter): boolean {
  return (
    filter.status !== 'all' ||
    filter.forge !== 'all' ||
    filter.advisories !== 'all' ||
    filter.release !== 'all' ||
    filter.query !== '' ||
    filter.author !== '' ||
    filter.committed !== '' ||
    filter.package !== 'all' ||
    filter.needs !== 'all'
  );
}

// The newest commit's author as a pick saves it.
const authorKey = (b: MainBranch) =>
  `${b.forge}:${b.commit?.author ?? ''}`.toLowerCase();

// A row with no commit time is in no range.
const committedWithin = (b: MainBranch, minutes: string) =>
  minutesAgo(b.commit?.committedAt ?? '') <= Number(minutes);

// Whether the newest commit is by a picked author and young enough. No pick and
// no range keep everything.
const matchesCommit = (b: MainBranch, authors: string[], minutes: string) =>
  (authors.length === 0 || authors.includes(authorKey(b))) &&
  (minutes === '' || committedWithin(b, minutes));

// The one author every row the other filters keep was last committed by,
// named on the button in place of All (#8585).
export function sharedAuthor(
  branches: MainBranch[],
  filter: MainBranchFilter,
): string | undefined {
  const rows = applyFilter(branches, { ...filter, author: '' });
  const [first] = rows;
  if (!first?.commit?.author) return undefined;
  const key = authorKey(first);
  return rows.every((b) => authorKey(b) === key) ? key : undefined;
}

// The authors the pick offers, each counted over the rows the other filters
// keep. A picked one stays at zero, so it can be unticked.
export function authorOptions(
  branches: MainBranch[],
  filter: MainBranchFilter,
): PickChoice[] {
  const rows = applyFilter(branches, { ...filter, author: '' });
  const counts = new Map<string, number>();
  for (const b of rows)
    counts.set(authorKey(b), (counts.get(authorKey(b)) ?? 0) + 1);
  const picked = parsePick(filter.author);
  const listed = [
    ...rows.map((b) => ({ forge: b.forge, author: b.commit?.author ?? '' })),
    ...picked
      .filter((key) => !counts.has(key))
      .map((key) => ({
        forge: key.slice(0, key.indexOf(':')),
        author: repoName(key),
      })),
  ];
  return authorChoices(listed).map((choice) => {
    const { name, bot } = authorParts(choice.text);
    return {
      ...choice,
      text: name,
      detail: String(counts.get(choice.value) ?? 0),
      tag: bot ? 'bot' : undefined,
    };
  });
}

// The commit ages worth offering (#1427): those some row is in, given the
// other filters, plus the picked one.
export function committedOffered(
  branches: MainBranch[],
  filter: MainBranchFilter,
): Set<string> {
  const rows = applyFilter(branches, { ...filter, committed: '' });
  return new Set(
    AGE_RANGES.map((r) => r.value).filter(
      (v) => v === filter.committed || rows.some((b) => committedWithin(b, v)),
    ),
  );
}

// Merged work the server counted. A comparison it couldn't read is not work.
const hasUnreleased = (b: MainBranch) =>
  Boolean(b.unreleased && !b.unreleased.unknown);

// A deployment that failed and has not been followed by a success.
const hasFailedDeployment = (b: MainBranch) =>
  (b.deployments ?? []).some((d) => d.state === 'failed');

// A row whose packages are not read yet is not narrowed by them.
const matchesPackage = ({ packageTypes }: MainBranch, pick: string) =>
  pick === 'all' ||
  packageTypes === undefined ||
  (pick === 'none' ? packageTypes.length === 0 : packageTypes.includes(pick));

// How many rows each package pill would show (#8484).
function packageCounts(branches: readonly MainBranch[]) {
  const types: Record<string, number> = {};
  for (const type of branches.flatMap((b) => b.packageTypes ?? []))
    types[type] = (types[type] ?? 0) + 1;
  return {
    all: branches.length,
    none: branches.filter((b) => b.packageTypes?.length === 0).length,
    types,
  };
}

type RepoRef = { forge: string; fullName: string };

// Each row with its open alerts that aren't advisories, what the Alerts filter
// counts (#8044). A null list is not read yet, or its read failed: it says
// nothing, so no row can be called clean.
export function withAlerts<T extends RepoRef>(
  rows: T[],
  alerts: {
    secrets: readonly RepoRef[] | null;
    reports: readonly RepoRef[] | null;
    code: readonly RepoRef[] | null;
  },
): (T & {
  leakedSecrets?: number;
  otherAlerts: number;
  alertsUnread: boolean;
})[] {
  const key = (r: RepoRef) => `${r.forge}:${r.fullName}`;
  const count = (list: readonly RepoRef[]) => {
    const by = new Map<string, number>();
    for (const item of list) by.set(key(item), (by.get(key(item)) ?? 0) + 1);
    return (row: T) => by.get(key(row)) ?? 0;
  };
  const secrets = alerts.secrets ? count(alerts.secrets) : null;
  const reports = count(alerts.reports ?? []);
  const code = count(alerts.code ?? []);
  const alertsUnread = !alerts.secrets || !alerts.reports || !alerts.code;
  return rows.map((row) => ({
    ...row,
    leakedSecrets: secrets?.(row),
    otherAlerts: reports(row) + code(row),
    alertsUnread,
  }));
}

// Rows whose secrets are not read yet are not narrowed to the leaked ones.
const matchesAlerts = (b: MainBranch, pick: AdvisoryFilter) => {
  if (pick === 'all') return true;
  if (pick === 'leaked') return b.leakedSecrets !== 0;
  return advisoryChoice(b) === pick;
};

const hasLeakedSecret = (b: MainBranch) => (b.leakedSecrets ?? 0) > 0;

// Where one environment stands, and the deployment that says so: the attempt
// under way, else a failed finish, else what is live. Here so the Branches
// page's tab count (#9375) needn't load the Deployments tab's module.
export function environmentState(env: Schema<'Environment'>) {
  if (env.attempt) return [env.attempt.state, env.attempt] as const;
  if (env.finished?.state === 'failed')
    return ['failed', env.finished] as const;
  return env.live ? (['deployed', env.live] as const) : null;
}

// What marks a branch row "Needs you" (#8876), read by its chip and by the
// filter. A line is hidden only when it can be named to hide.
export const failedDeployments = (b: MainBranch) =>
  (b.deployments ?? []).filter(
    (d) => d.state === 'failed' && !(d.hideId && d.hidden),
  );
export const shownScheduledFailures = (b: MainBranch) =>
  (b.scheduledFailures ?? []).filter((r) => !r.hidden);
export const shownMissedSchedules = (b: MainBranch) =>
  (b.missedSchedules ?? []).filter((r) => !r.hidden);
export const shownInactiveSchedules = (b: MainBranch) =>
  (b.inactiveSchedules ?? []).filter((w) => !w.hidden);

// The branch's own wait and each deployment's, a hidden line aside.
export const shownApprovals = (b: MainBranch) =>
  [b.approval, ...(b.deploymentApprovals ?? [])].flatMap((a) =>
    a && !a.hidden ? [a] : [],
  );

const needsYou = (b: MainBranch) =>
  failedDeployments(b).length > 0 ||
  shownScheduledFailures(b).length > 0 ||
  shownMissedSchedules(b).length > 0 ||
  shownInactiveSchedules(b).length > 0 ||
  // Not through row-marks: that module would leave the header's chunk and give
  // every page one more script to load.
  shownApprovals(b).length > 0;

// Whether the row is under the forge, alert and release picks.
const matchesChoices = (
  b: MainBranch,
  { forge, advisories, release }: MainBranchFilter,
) =>
  (forge === 'all' || b.forge === forge) &&
  matchesAlerts(b, advisories) &&
  (release === 'all' ||
    (release === 'unreleased' ? hasUnreleased(b) : hasFailedDeployment(b)));

// The rows a filter keeps, in the order given: the page sorts them first with
// sortMainBranches, and a sort here would only fight it.
export function applyFilter(
  branches: MainBranch[],
  filter: MainBranchFilter,
): MainBranch[] {
  const query = filter.query.trim();
  const authors = parsePick(filter.author);
  return branches.filter((b) => {
    if (!matchesCommit(b, authors, filter.committed)) return false;
    if (filter.status !== 'all' && filedStatus(b) !== filter.status)
      return false;
    if (!matchesChoices(b, filter)) return false;
    if (!matchesPackage(b, filter.package)) return false;
    if (filter.needs === 'you' && !needsYou(b)) return false;
    if (!query) return true;
    return [
      b.fullName,
      b.branch,
      b.commit?.sha,
      b.commit?.subject,
      b.commit?.author,
      ...b.failingJobs,
    ].some((part) => part && searchMarks(part, query).length > 0);
  });
}

// Which alert choice a row falls under, leaked secrets aside. An absent
// advisory answer is unknown too: no source reading a repo says nothing about
// it.
function advisoryChoice(
  b: MainBranch,
): Exclude<AdvisoryFilter, 'all' | 'leaked'> {
  if (hasLeakedSecret(b) || (b.otherAlerts ?? 0) > 0) return 'has';
  if (b.advisories?.state !== 'known') return 'unknown';
  if (b.advisories.count > 0) return 'has';
  // A zero over part of the lock files, or with another kind of alert still
  // unread, is not a clean bill.
  return b.advisories.partial || b.alertsUnread ? 'unknown' : 'none';
}

// How many rows each choice holds.
export function advisoryCounts(branches: readonly MainBranch[]) {
  const counts = { leaked: 0, has: 0, none: 0, unknown: 0 };
  for (const b of branches) {
    counts[advisoryChoice(b)]++;
    if (hasLeakedSecret(b)) counts.leaked++;
  }
  return counts;
}

// The advisory choices worth offering, the same way as the forges: those some
// row would show under, given the other filters, plus "Any" and the active one.
export function offeredAdvisories(
  branches: MainBranch[],
  filter: MainBranchFilter,
): Set<AdvisoryFilter> {
  const offered = new Set<AdvisoryFilter>(['all', filter.advisories]);
  for (const b of applyFilter(branches, { ...filter, advisories: 'all' })) {
    offered.add(advisoryChoice(b));
    if (hasLeakedSecret(b)) offered.add('leaked');
  }
  return offered;
}

// The status pills worth offering (#1427): those some row would show if
// clicked, given the forge and the search, plus "All" and the one that is
// active, so it can be seen and cleared.
export function offeredStatuses(
  branches: MainBranch[],
  filter: MainBranchFilter,
): Set<StatusPill> {
  const offered = new Set<StatusPill>(['all', filter.status]);
  for (const b of applyFilter(branches, { ...filter, status: 'all' }))
    offered.add(filedStatus(b));
  return offered;
}

// Per-forge counts for the toggle, from the rows themselves: one key for
// each forge forgeIds() lists, so a forge the server added is counted too.
export function forgeCounts(branches: MainBranch[]): Record<string, number> {
  const counts: Record<string, number> = { all: branches.length };
  for (const forge of forgeIds())
    setOwn(counts, forge, branches.filter((b) => b.forge === forge).length);
  return counts;
}

// What the filter chips read (#5540): each group counts the rows the other
// groups and the search keep, so a chip says what choosing it would show. A
// group's own choice doesn't narrow it, and its "All" is every row of that set.
// The nav pill is not one of these: it counts every branch.
export function chipCounts(branches: MainBranch[], filter: MainBranchFilter) {
  const without = (group: Partial<MainBranchFilter>) =>
    applyFilter(branches, { ...filter, ...group });
  const forAdvisories = without({ advisories: 'all' });
  const forRelease = without({ release: 'all' });
  const forNeeds = without({ needs: 'all' });
  return {
    needs: { all: forNeeds.length, you: forNeeds.filter(needsYou).length },
    status: countMainBranches(without({ status: 'all' })),
    forge: forgeCounts(without({ forge: 'all' })),
    advisories: {
      all: forAdvisories.length,
      ...advisoryCounts(forAdvisories),
    },
    release: {
      all: forRelease.length,
      unreleased: forRelease.filter(hasUnreleased).length,
      failed: forRelease.filter(hasFailedDeployment).length,
    },
    package: packageCounts(without({ package: 'all' })),
  };
}

const STATUS_KEYS: StatusPill[] = [
  'all',
  'failed',
  'passed',
  'running',
  'queued',
  'cancelled',
  'awaiting_approval',
  'unknown',
  'none',
];

// Each filter group of the page as drawn: what every row left by the other
// filters shares takes the place of "All" (#8585).
export function branchChoiceGroups(
  branches: MainBranch[],
  filter: MainBranchFilter,
  chips: ReturnType<typeof chipCounts>,
) {
  const status = Object.fromEntries(
    STATUS_KEYS.map((key) => [key, statusCount(chips.status, key)]),
  );
  const { types, ...packages } = chips.package;
  return {
    needs: choiceGroup<NeedsFilter>(filter.needs, 'all', chips.needs),
    status: choiceGroup<StatusPill>(filter.status, 'all', status),
    forge: choiceGroup<ForgeFilter>(filter.forge, 'all', chips.forge),
    // Unread alert lists make rows Unknown for now, which is no answer to show.
    advisories: choiceGroup<AdvisoryFilter>(
      filter.advisories,
      'all',
      branches.some((b) => b.alertsUnread) ? {} : chips.advisories,
    ),
    release: choiceGroup<ReleaseFilter>(filter.release, 'all', chips.release),
    package: choiceGroup<string>(filter.package, 'all', {
      ...types,
      ...packages,
    }),
    committed:
      sharedRange(
        applyFilter(branches, { ...filter, committed: '' }),
        filter.committed,
        committedWithin,
      ) ?? '',
  };
}

// The rows' and dialogs' age of a past moment, a date once it is old.
export { ago } from './time.svelte.js';

// "4m 12s", "1h 03m", "35s".
export function duration(seconds: number | null): string {
  if (seconds === null || seconds < 0) return '';
  if (seconds < 60) return `${seconds}s`;
  const m = Math.floor(seconds / 60);
  if (m < 60) return `${m}m ${String(seconds % 60).padStart(2, '0')}s`;
  return `${Math.floor(m / 60)}h ${String(m % 60).padStart(2, '0')}m`;
}

// The filter is saved with the other pages' filters (filters.ts, #1620): a
// `branches` group of plain strings in the shared cookie for the first paint
// and in the server copy for a second browser. These two convert between that
// group and the filter, and a stale or hand-edited value reads as its default.
export const MAIN_BRANCH_STATUSES = [
  'all',
  'failed',
  'running',
  'queued',
  'passed',
  'cancelled',
  'awaiting_approval',
  'unknown',
  'none',
];
const ADVISORY_CHOICES = ['all', 'leaked', 'has', 'none', 'unknown'];

export function filterFromState(
  saved: Record<string, string> | undefined,
): MainBranchFilter {
  const status = MAIN_BRANCH_STATUSES.includes(saved?.status ?? '')
    ? (saved?.status as StatusPill)
    : 'all';
  const forge =
    saved?.forge === 'all' || isKnownForge(saved?.forge)
      ? (saved?.forge as ForgeFilter)
      : 'all';
  const advisories = ADVISORY_CHOICES.includes(saved?.advisories ?? '')
    ? (saved?.advisories as AdvisoryFilter)
    : 'all';
  const release: ReleaseFilter =
    saved?.release === 'unreleased' || saved?.release === 'failed'
      ? saved.release
      : 'all';
  const query =
    typeof saved?.query === 'string' ? saved.query.slice(0, 200) : '';
  // Held to the limits the pick control holds them to.
  const author =
    typeof saved?.author === 'string'
      ? joinLabels(parsePick(saved.author))
      : '';
  const committed = AGE_RANGES.some((r) => r.value === saved?.committed)
    ? (saved?.committed as string)
    : '';
  // Any type a forge may name, so the shape is checked and not a list.
  const pick = /^[\w.-]{1,40}$/.test(saved?.package ?? '')
    ? (saved?.package as string)
    : 'all';
  return {
    status,
    forge,
    advisories,
    release,
    query,
    author,
    committed,
    package: pick,
    needs: saved?.needs === 'you' ? 'you' : 'all',
  };
}

// A link (a release, an advisories page) is shown only for an http(s) url, so
// anything else (javascript:, data:) is never put in a href.
export function httpHref(url: string): string | null {
  try {
    const parsed = new URL(url);
    return parsed.protocol === 'https:' || parsed.protocol === 'http:'
      ? url
      : null;
  } catch {
    return null;
  }
}

export function filterToState(
  filter: MainBranchFilter,
): Record<string, string> {
  return {
    status: filter.status,
    forge: filter.forge,
    advisories: filter.advisories,
    release: filter.release,
    query: filter.query,
    // Written while empty too: a browser takes only the keys the server copy
    // has, so a cleared pick has to be in it.
    author: filter.author,
    committed: filter.committed,
    package: filter.package,
    needs: filter.needs,
  };
}

export type AdvisoryPill = {
  // The severity, or 'counted' for a count with no severity.
  tone: AdvisorySeverity | 'counted';
  text: string;
  href: string | null;
  // Said on hover, for a count that covers only part of the lock files.
  hint?: string;
};

const PARTIAL_HINT =
  'Some packages in the lock files are not public, so they were not checked.';

// What the advisories pill on a row says, or null for no pill: no field means
// no source reads this forge, a known zero is not worth an alarm, and an
// unknown answer is said once for the page (advisoryCoverage), not per row.
// The severity is a word, so colour is never the only carrier (WCAG 1.4.1).
export function advisoryPill(a: Advisories | undefined): AdvisoryPill | null {
  if (!a || a.state === 'unknown') return null;
  if (a.count <= 0) {
    // Nothing found among what was checked is not "none" when part was not.
    return a.partial
      ? {
          tone: 'counted',
          text: 'None found, partly checked',
          href: null,
          hint: PARTIAL_HINT,
        }
      : null;
  }
  const noun = a.count === 1 ? 'advisory' : 'advisories';
  const href = a.url ? httpHref(a.url) : null;
  const words = a.highest
    ? `${a.count} ${noun}, ${a.highest}`
    : `${a.count} ${noun}`;
  return {
    tone: a.highest ?? 'counted',
    text: a.partial ? `At least ${words}` : words,
    href,
    ...(a.partial ? { hint: PARTIAL_HINT } : {}),
  };
}

// How much of one forge's advisory data was readable. 'none': every row that
// has an answer says unknown, so the page shows one notice about the cause.
// 'partial': a mix, so only the unknown rows get a quiet cue. 'full': nothing
// to say. Rows with no field (no source reads that forge) don't count.
// Where the source says an unknown needs a reason, a row counts only with one:
// an unknown with none is usually a repo with no lock file, and `not_enabled`
// means advisories are off for the whole forge.
export type AdvisoryCoverage = 'full' | 'partial' | 'none';
export type AdvisoryForge = string;

// Whether the row's advisories are unknown in a way the page should say. A
// forge the page has no facts for says nothing, rather than reading like another one.
export function advisoryRowUnreadable(b: MainBranch): boolean {
  if (b.advisories?.state !== 'unknown') return false;
  const facts = advisoryFactsOf(b.forge);
  if (!facts) return false;
  if (!facts.unknownNeedsReason) return true;
  const r = b.advisories.reason;
  return !!r && r !== 'not_enabled';
}

export function advisoryCoverage(
  branches: readonly MainBranch[],
  forge: AdvisoryForge,
): AdvisoryCoverage {
  let unknown = 0;
  let known = 0;
  for (const b of branches) {
    if (b.forge !== forge || !b.advisories) continue;
    if (advisoryRowUnreadable(b)) unknown++;
    else if (b.advisories.state !== 'unknown') known++;
  }
  if (unknown === 0) return 'full';
  return known === 0 ? 'none' : 'partial';
}

// The coverage of every forge the rows name, so a page looks a row's forge up
// instead of choosing between two by name.
export function advisoryCoverageByForge(
  branches: readonly MainBranch[],
): Record<string, AdvisoryCoverage> {
  const by: Record<string, AdvisoryCoverage> = {};
  for (const forge of new Set(branches.map((b) => b.forge))) {
    setOwn(by, forge, advisoryCoverage(branches, forge));
  }
  return by;
}

// The one cause every unreadable row of a forge shares, or null when the rows
// disagree or the server named none. The page notice names a cause only when
// it is sure.
export function advisoryUnknownReason(
  branches: readonly MainBranch[],
  forge: AdvisoryForge,
): Exclude<AdvisoryReason, 'not_enabled'> | null {
  let shared: Exclude<AdvisoryReason, 'not_enabled'> | null = null;
  for (const b of branches) {
    if (b.forge !== forge || !advisoryRowUnreadable(b)) continue;
    const r = b.advisories?.reason;
    if (!r || r === 'not_enabled') return null;
    if (shared && shared !== r) return null;
    shared = r;
  }
  return shared;
}

type AdvisoryNoticeReason = Exclude<AdvisoryReason, 'not_enabled'>;

// What the page says about one advisory source, keyed by the source the forge's
// capabilities name (advisorySource), never by the forge's own name. A forge
// whose source has no entry gets NEUTRAL_ADVISORY_WORDS, so it never reads like
// another source.
export type AdvisoryWords = (
  forgeLabel: string,
  sourceLabel?: string,
) => string;

// How a sentence names the source when the server did not say which it is.
export const sourceNameOr = (sourceLabel?: string) =>
  sourceLabel || 'The advisory source';

export type AdvisorySourceWords = {
  // The notice's data-testid.
  testId: string;
  // What the notice says for a cause. Whether the owner has anything to do
  // differs by cause: a rate limit clears by itself, a refusal needs a token.
  // Each takes the forge's name, then the source's name as the server sent it.
  reasons: Partial<Record<AdvisoryNoticeReason, AdvisoryWords>>;
  // Said when the rows share no cause, or the cause has no sentence above.
  fallback: AdvisoryWords;
  // The hover hint on an unreadable row's cue, by cause. A cause without one
  // keeps the plain label.
  rowHints: Partial<Record<AdvisoryNoticeReason, string>>;
  // Says how a permission is granted, for the causes a grant fixes.
  grantNote: string | null;
  // The page that explains the notice, or null for none.
  help: { href: string; text: (label: string) => string } | null;
  // The row's pill opens the advisories dialog only when it also has a url.
  dialogNeedsUrl: boolean;
};

const MAIN_BRANCHES_DOC = '/help/fix-advisories-that-cant-be-read';

export const NEUTRAL_ADVISORY_WORDS: AdvisorySourceWords = {
  testId: 'other-advisories-notice',
  reasons: {},
  fallback: () => 'The forge did not answer the read.',
  rowHints: {},
  grantNote: null,
  help: null,
  dialogNeedsUrl: true,
};

export const ADVISORY_WORDS_BY_SOURCE: Record<string, AdvisorySourceWords> = {
  // Dependabot alerts: the permission is the usual cause.
  dependabot: {
    testId: 'advisories-notice',
    reasons: {
      refused: (label) =>
        `${label} refused the read: the credential lacks the Dependabot alerts permission (read-only).`,
      switched_off: (label) =>
        `${label} says Dependabot alerts are switched off on the repository, or the credential can't see it.`,
      throttled: (label) =>
        `${label} is rate limiting the dashboard. This clears by itself, and no permission needs changing.`,
      failed: (label) =>
        `${label} returned an error reading the alerts. The dashboard tries again shortly, and no permission needs changing.`,
      too_many: () =>
        'A repository has more open alerts than the dashboard reads in one go, so it shows no count rather than a short one.',
    },
    fallback: (label) =>
      `Most likely the credential lacks the Dependabot alerts permission (read-only), or alerts are switched off on the repo. A rate limit or a ${label} error looks the same.`,
    grantNote:
      'A permission you just accepted can take up to an hour and a quarter to show; saving Settings reads them again at once.',
    help: {
      href: `${MAIN_BRANCHES_DOC}#give-the-credential-the-permission`,
      text: () => 'How to grant it',
    },
    rowHints: {},
    dialogNeedsUrl: true,
  },
  // OSV over the lock files: no permission to grant.
  osv: {
    testId: 'osv-advisories-notice',
    reasons: {
      failed: (_forge, source) =>
        `${sourceNameOr(source)} could not be reached, or a lock file could not be read or is over 8 megabytes. The dashboard tries again shortly.`,
      too_many: () =>
        'A lock file lists more packages, or a repository matches more advisories, than the dashboard reads in one go, so it shows no count rather than a short one.',
    },
    fallback: (_forge, source) =>
      `${sourceNameOr(source)} may be unreachable, or a lock file could not be read, was over 8 megabytes or lists too many packages.`,
    rowHints: {
      failed: 'Advisories unknown: the read failed',
      too_many: 'Advisories unknown: too much to read',
    },
    grantNote: null,
    help: {
      href: '/help/check-advisories-on-forgejo',
      text: (label) => `How ${label} advisories are read`,
    },
    dialogNeedsUrl: false,
  },
};

// The words for a forge's advisory source, neutral for one nobody wrote.
export function advisoryWordsFor(forge: string): AdvisorySourceWords {
  const source = advisoryFactsOf(forge)?.source;
  return (
    (source && ownOf(ADVISORY_WORDS_BY_SOURCE, source)) ||
    NEUTRAL_ADVISORY_WORDS
  );
}

// The wording for one cause of unreadable advisories, or undefined for a cause
// the forge's source has none for. The reason comes from the server, so
// `constructor` is a cause nobody wrote words for.
export function advisoryReasonText(
  forge: string,
  reason: string,
): string | undefined {
  const words = ownOf(
    advisoryWordsFor(forge).reasons as Record<string, AdvisoryWords>,
    reason,
  );
  return words?.(forgeLabelOf(forge), advisorySourceLabelOf(forge));
}

// Whether the row's pill opens the advisories dialog on this page.
export function advisoryPillOpensDialog(
  forge: string,
  pill: Pick<AdvisoryPill, 'href'>,
): boolean {
  if (!advisoryFactsOf(forge)) return false;
  return !advisoryWordsFor(forge).dialogNeedsUrl || !!pill.href;
}

// The hover hint on one unreadable row's cue. A source with no hint keeps the plain label.
export function advisoryRowHint(b: MainBranch): string {
  const hints = advisoryWordsFor(b.forge).rowHints as Record<string, string>;
  const r = b.advisories?.reason;
  return (r && ownOf(hints, r)) || 'Advisories unknown';
}

// Only a refusal or switched-off alerts are fixed with the permission steps.
export function advisoryReasonNeedsGrant(
  r: Exclude<AdvisoryReason, 'not_enabled'>,
): boolean {
  return r === 'refused' || r === 'switched_off';
}

// The times a row may show. A failed check outranks a running one in the
// status, so the counts say whether anything is still going: until nothing is,
// the branch has no finish time, whatever the last read carried (#6143).
export function branchTimes(
  b: Pick<MainBranch, 'status' | 'checks' | 'commit' | 'finishedAt'>,
): { unfinished: boolean; committed: string | null; finished: string | null } {
  const unfinished =
    b.status === 'running' ||
    (b.checks?.running ?? 0) > 0 ||
    (b.checks?.waiting ?? 0) > 0;

  return {
    unfinished,
    committed: b.commit?.committedAt ?? null,
    finished: unfinished ? null : (b.finishedAt ?? null),
  };
}

export type RepoCount = { icon: 'star' | 'fork'; text: string; label: string };

const COMPACT = new Intl.NumberFormat('en', {
  notation: 'compact',
  maximumFractionDigits: 1,
});

// The counts a row draws: a public repository's, above zero.
export function repoCounts(
  b: Pick<MainBranch, 'visibility' | 'stars' | 'forks'>,
): RepoCount[] {
  if (b.visibility !== 'public') return [];
  const counts = [
    ['star', b.stars ?? 0],
    ['fork', b.forks ?? 0],
  ] as const;
  return counts
    .filter(([, n]) => n > 0)
    .map(([icon, n]) => ({
      icon,
      text: COMPACT.format(n).replace('K', 'k'),
      label: `${n} ${icon}${n === 1 ? '' : 's'}`,
    }));
}
