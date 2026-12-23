// What the Insights page works out from the items it is given: which age
// bucket each falls in, and how repos rank. Pure, so it is tested without a
// browser (insights.test.ts); the page only draws the answers.
// https://github.com/alrayyes/forge-dashboard/issues/1383

import type { Schema } from './data/api.js';
import { repoKey } from './data/repo-ref.js';
import { ciBucket } from './data/row-matching.js';
import type { FilterableItem } from './filters';
import { forgeLabelOf } from './forges.js';
import { type PickChoice, pickSummary, repoName } from './label-filter';

// One bar per CI status the API has, and Queued beside Running for the rows the
// server says only wait for a runner. The Record makes a new status fail the
// type check, so the bars keep adding up to the total (#6199).
type CiBar = Schema<'CIStatus'> | 'queued';
const CI_BARS: Record<CiBar, { label: string; className: string }> = {
  success: { label: 'Passing', className: 'ci-good' },
  failure: { label: 'Failing', className: 'ci-critical' },
  pending: { label: 'Running', className: 'ci-warning' },
  queued: { label: 'Queued', className: 'ci-queued' },
  cancelled: { label: 'Cancelled', className: 'ci-neutral' },
  none: { label: 'No checks', className: 'ci-neutral' },
};

export const CI_STATES = (Object.keys(CI_BARS) as CiBar[]).map((key) => ({
  key,
  ...CI_BARS[key],
}));

// The bar a pull request is counted in.
export function ciBarOf(item: FilterableItem): CiBar | undefined {
  const bar = item.queuedOnly === true ? 'queued' : ciBucket(item);
  return bar && Object.hasOwn(CI_BARS, bar) ? (bar as CiBar) : undefined;
}

export function countByCi(items: FilterableItem[]) {
  const counts = Object.fromEntries(CI_STATES.map((s) => [s.key, 0])) as Record<
    CiBar,
    number
  >;
  for (const item of items) {
    const bar = ciBarOf(item);
    if (bar) counts[bar]++;
  }
  return counts;
}

const REPO_RANK_CAP = 10;

// Fixed age buckets, oldest-catch-all last so nothing older ever gets
// dropped instead of counted.
export const AGE_BUCKETS = [
  { key: 'lt1', label: '<1 day', maxHours: 24 },
  { key: '1to3', label: '1-3 days', maxHours: 24 * 3 },
  { key: '3to7', label: '3-7 days', maxHours: 24 * 7 },
  { key: '7to30', label: '7-30 days', maxHours: 24 * 30 },
  { key: '30plus', label: '30+ days', maxHours: Number.POSITIVE_INFINITY },
] as const;

export function bucketForAge(hoursOld: number): string {
  const bucket = AGE_BUCKETS.find((b) => hoursOld < b.maxHours);
  return bucket ? bucket.key : AGE_BUCKETS[AGE_BUCKETS.length - 1].key;
}

export function bucketAges(items: FilterableItem[], now = Date.now()) {
  const counts: Record<string, number> = {};
  for (const b of AGE_BUCKETS) counts[b.key] = 0;
  for (const item of items) {
    const hoursOld =
      (now - new Date(item.createdAt).getTime()) / (60 * 60 * 1000);
    counts[bucketForAge(hoursOld)]++;
  }
  const maxCount = Math.max(...AGE_BUCKETS.map((b) => counts[b.key]));
  return { counts, maxCount };
}

// Ranked by count, single neutral hue — repo identity rides the label,
// not a color, since a fixed categorical hue order doesn't scale past
// a handful of repos.
export function rankByRepo(items: FilterableItem[]) {
  // Keyed by forge too: the same owner/name on two forges is two repos (#6200).
  const entries = new Map<
    string,
    { forge: string; repo: string; count: number }
  >();
  for (const { forge, repo } of items) {
    const key = repoKey(forge, repo);
    const entry = entries.get(key) ?? { forge, repo, count: 0 };
    entry.count++;
    entries.set(key, entry);
  }
  const ranked = [...entries.values()].sort((a, b) => b.count - a.count);
  const top = ranked.slice(0, REPO_RANK_CAP);
  const maxCount = top.length > 0 ? top[0].count : 0;
  const remaining = ranked.length - top.length;
  return { top, maxCount, remaining };
}

// What to say when the filters, not an empty forge, left a kind of item with
// nothing to chart. Empty when they did not (#6202).
export function filteredOutNote(
  pulls: { total: number; shown: number },
  issues: { total: number; shown: number },
): string {
  const kinds = [
    pulls.total > 0 && pulls.shown === 0 ? 'pull requests' : '',
    issues.total > 0 && issues.shown === 0 ? 'issues' : '',
  ].filter(Boolean);
  return kinds.length
    ? `Your filters match no open ${kinds.join(' or ')}.`
    : '';
}

// The one line beside the phone's Filters button: what is scoping the charts
// while the controls are out of sight. Picks arrive as they are saved,
// lowercase and with the forge, so each is read from what its control offers.
export function filterSummary(
  picked: {
    forge: string;
    repo: string[];
    author: string[];
    label: string[];
    title: string;
  },
  offered: Partial<Record<'repo' | 'author' | 'label', PickChoice[]>> = {},
): string {
  const parts: string[] = picked.forge ? [`Forge ${picked.forge}`] : [];
  for (const [noun, key, unoffered] of [
    ['Repo', 'repo', repoName],
    ['Author', 'author', repoName],
    ['Label', 'label', (value: string) => value],
  ] as const) {
    const values = picked[key];
    if (values.length === 0) continue;
    const words = { all: '', many: `${key}s` };
    const text = pickSummary(values, offered[key] ?? [], words, unoffered);
    parts.push(values.length === 1 ? `${noun} ${text}` : text);
  }
  if (picked.title) parts.push(`Title "${picked.title}"`);
  return parts.join(', ') || 'No filters';
}

// The counts are links to the list that shows the same rows (#6197). Bots and
// releases have their own pages, so a count is split by the page each pull
// request is listed on.
export type ListPage = 'pull-requests' | 'bots' | 'releases';
const LIST_OF_KIND = {
  regular: 'pull-requests',
  dependency: 'bots',
  release: 'releases',
} as const satisfies Record<string, ListPage>;

export function splitByList(items: FilterableItem[]) {
  return Object.values(LIST_OF_KIND)
    .map((list) => ({
      list: list as ListPage,
      count: items.filter(
        (item) => LIST_OF_KIND[item.kind ?? 'regular'] === list,
      ).length,
    }))
    .filter((part) => part.count > 0);
}

// What a count is of: one CI bar, or one repository.
export type Counted = {
  ci?: CiBar;
  repo?: { forge: string; repo: string };
};

// The filters scoping the charts, which the list has to take over.
export type ChartScope = {
  forge: string;
  repo: string[];
  author: string[];
  label: string[];
  title: string;
  showDependencyDashboard: boolean;
};

// The CI bars by the names the address gives the pills.
const CI_PARAM: Record<CiBar, string> = {
  success: 'passing',
  failure: 'failing',
  pending: 'running',
  queued: 'queued',
  cancelled: 'cancelled',
  none: 'no-checks',
};

export function listHref(
  page: ListPage | 'issues',
  scope: ChartScope,
  { ci, repo }: Counted,
): string {
  const query = new URLSearchParams();
  if (scope.forge) query.set('forge', scope.forge);
  for (const value of repo ? [repoKey(repo.forge, repo.repo)] : scope.repo)
    query.append('repo', value);
  for (const value of scope.author) query.append('author', value);
  for (const value of scope.label) query.append('label', value);
  if (scope.title) query.set('title', scope.title);
  if (ci) query.set('ci', CI_PARAM[ci]);
  if (page === 'issues')
    query.set(
      'dependency-dashboard',
      scope.showDependencyDashboard ? 'show' : 'hide',
    );
  else query.set('drafts', 'no');
  return `/${page}.html?${query}`;
}

const LIST_NAMES = {
  'pull-requests': 'Pull requests',
  bots: 'Bots',
  releases: 'Releases',
  issues: 'Issues',
} as const;

const LIST_NOUNS = {
  'pull-requests': 'pull request',
  bots: 'bot pull request',
  releases: 'release pull request',
  issues: 'issue',
} as const;

export function linkName(
  count: number,
  page: ListPage | 'issues',
  { ci, repo }: Counted,
): string {
  const noun = `${LIST_NOUNS[page]}${count === 1 ? '' : 's'}`;
  let what = noun;
  if (ci === 'none') what = `${noun} with no checks`;
  else if (ci) what = `${CI_PARAM[ci]} ${noun}`;
  else if (repo)
    what = `${noun} in ${repo.repo} on ${forgeLabelOf(repo.forge)}`;
  return `${count} ${what}, open the ${LIST_NAMES[page]} list`;
}
