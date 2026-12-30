// What the Deployments tab makes of the environments the server sends on the
// main branch rows: one row per repository and environment, its words, the
// order, the filters and what is remembered of them.

import type { Schema } from '#lib/data/api.js';
import { httpHref } from '#lib/main-branches.js';
import { effectiveZone, elapsedShort, oldDate } from '#lib/time.svelte.js';
import { type CiPillModel, ciPillModel } from '#lib/ui/ci-pill-model.js';

export type DeploymentBranch = Pick<
  Schema<'MainBranch'>,
  'fullName' | 'url' | 'staleSince' | 'environments' | 'environmentsError'
> & { forge: string };

type Environment = Schema<'Environment'>;
export type Deployment = Schema<'EnvironmentDeployment'>;
// An attempt waiting for approval also says whether you may give it.
type Shown = Deployment &
  Partial<
    Pick<
      Schema<'DeploymentAttempt'>,
      'canApprove' | 'cannotApprove' | 'environments'
    >
  >;

// In the order the status sort and the filter pills follow.
export const DEPLOY_STATES = [
  { id: 'failed', label: 'Failed' },
  { id: 'approval', label: 'Waiting for approval' },
  { id: 'waiting', label: 'Waiting' },
  { id: 'running', label: 'Running' },
  { id: 'deployed', label: 'Deployed' },
] as const;

export type DeployState = (typeof DEPLOY_STATES)[number]['id'];

export const DEPLOY_SORTS = [
  { value: 'status', label: 'Sorted by Status' },
  { value: 'newest', label: 'Sorted by Newest' },
  { value: 'behind', label: 'Sorted by Most behind' },
  { value: 'repo', label: 'Sorted by Repository' },
] as const;

export type DeploySort = (typeof DEPLOY_SORTS)[number]['value'];

export type Version = { text: string; tag: boolean };

export const versionOf = (d: Deployment): Version =>
  d.tag ? { text: d.tag, tag: true } : { text: d.sha, tag: false };

export type DeploymentRow = {
  key: string;
  forge: string;
  fullName: string;
  repoUrl: string;
  environment: string;
  historyUrl?: string;
  state: DeployState;
  // The deployment the row is about: the failed one, the one under way, or
  // what is live.
  deployment: Shown;
  version: Version;
  live?: Deployment;
  // The finished attempt that failed before the one now running.
  failedBefore?: Deployment;
  behind?: number;
  historyComplete: boolean;
  staleSince: string | null;
};

function current(env: Environment): [DeployState, Shown] | null {
  if (env.attempt) return [env.attempt.state, env.attempt];
  if (env.finished?.state === 'failed') return ['failed', env.finished];
  return env.live ? ['deployed', env.live] : null;
}

function rowOf(
  branch: DeploymentBranch,
  env: Environment,
  historyComplete: boolean,
): DeploymentRow | null {
  const found = current(env);
  if (!found) return null;
  const [state, deployment] = found;
  const failedBefore =
    state === 'running' && env.finished?.state === 'failed'
      ? env.finished
      : undefined;
  return {
    key: `${branch.forge}:${branch.fullName}:${env.name}`,
    forge: branch.forge,
    fullName: branch.fullName,
    repoUrl: branch.url,
    environment: env.name,
    historyUrl: env.historyUrl,
    state,
    deployment,
    version: versionOf(deployment),
    live: env.live,
    failedBefore,
    behind: env.behind,
    historyComplete,
    staleSince: branch.staleSince,
  };
}

export function rowsOf(branches: readonly DeploymentBranch[]): DeploymentRow[] {
  return branches.flatMap((branch) => {
    const envs = branch.environments;
    if (!envs) return [];
    return envs.items.flatMap(
      (env) => rowOf(branch, env, envs.historyComplete) ?? [],
    );
  });
}

export type StillOn = { version: Version } | { words: string };

/** What an environment is left on while the newest deployment isn't live. */
export function stillOn(row: DeploymentRow): StillOn | null {
  if (row.state === 'deployed') return null;
  if (row.live) return { version: versionOf(row.live) };
  return {
    words: row.historyComplete
      ? 'nothing live before it'
      : 'no earlier success in the last 50 deployments',
  };
}

// How far what is live lags: nothing when nothing is live or it isn't known.
const distance = (row: DeploymentRow) => (row.live ? row.behind : undefined);

export function behindText(row: DeploymentRow): string | null {
  const behind = distance(row);
  if (behind === undefined) return null;
  if (behind === 0) return 'up to date';
  return `${behind} ${behind === 1 ? 'commit' : 'commits'} behind`;
}

/** The address of what is live, its host in punycode. */
export function addressOf(
  row: DeploymentRow,
): { href: string; text: string } | null {
  const href = row.live?.address && httpHref(row.live.address);
  if (!href) return null;
  const { host, pathname } = new URL(href);
  return { href, text: host + pathname.replace(/\/$/, '') };
}

const VERBS: Record<DeployState, string> = {
  failed: 'failed',
  approval: 'waiting',
  waiting: 'waiting',
  running: 'started',
  deployed: 'deployed',
};

const isWaiting = (state: DeployState) =>
  state === 'approval' || state === 'waiting';

/** When it happened, or how long it has been waiting. */
export function whenOf(
  row: Pick<DeploymentRow, 'state' | 'deployment'>,
  now: number,
  zone: string = effectiveZone(),
): string {
  const { at } = row.deployment;
  const waiting = isWaiting(row.state);
  const verb = VERBS[row.state];
  if (!at) return verb;
  const date = oldDate(at, now, zone);
  if (date) return waiting ? `waiting since ${date}` : `${verb} ${date}`;
  const age = elapsedShort(at, now);
  if (age === 'just now')
    return waiting ? 'just started waiting' : `${verb} just now`;
  return waiting ? `waiting for ${age}` : `${verb} ${age} ago`;
}

type Face = Parameters<typeof ciPillModel>[0];

const FACES: Record<DeployState, Face> = {
  failed: { cls: 'failure filled', glyph: 'failure', word: 'Failed' },
  approval: {
    cls: 'pending',
    glyph: 'awaiting_approval',
    word: 'Waiting for approval',
    awaiting: true,
  },
  waiting: { cls: 'none', glyph: 'queued', word: 'Waiting' },
  running: { cls: 'pending', glyph: 'running', word: 'Running' },
  deployed: { cls: 'success filled', glyph: 'success', word: 'Deployed' },
};

/** The pill of a row approved here, until the server says what came of it. */
export const APPROVED_PILL = ciPillModel({
  cls: 'none',
  glyph: 'queued',
  word: 'Approved',
});

/** The status pill of a row. */
export function pillOf(state: DeployState): CiPillModel {
  const model = ciPillModel(FACES[state]);
  const full = state === 'failed' || state === 'deployed';
  return full ? { ...model, fill: 1 } : model;
}

export const repoKey = (row: { forge: string; fullName: string }) =>
  `${row.forge}:${row.fullName}`;

const byRepo = (a: DeploymentRow, b: DeploymentRow) =>
  a.fullName.localeCompare(b.fullName) ||
  a.forge.localeCompare(b.forge) ||
  a.environment.localeCompare(b.environment);

const time = (row: DeploymentRow) =>
  row.deployment.at ? Date.parse(row.deployment.at) : 0;

const newest = (a: DeploymentRow, b: DeploymentRow) => time(b) - time(a);

const rank = (row: DeploymentRow) =>
  DEPLOY_STATES.findIndex((s) => s.id === row.state);

const ORDERS: Record<
  DeploySort,
  (a: DeploymentRow, b: DeploymentRow) => number
> = {
  status: (a, b) => rank(a) - rank(b) || newest(a, b),
  newest,
  behind: (a, b) => (distance(b) ?? 0) - (distance(a) ?? 0),
  repo: () => 0,
};

export function sortRows(
  rows: readonly DeploymentRow[],
  sort: DeploySort,
): DeploymentRow[] {
  return [...rows].sort((a, b) => ORDERS[sort](a, b) || byRepo(a, b));
}

export type DeploymentFilter = {
  status: DeployState | 'all';
  environment: string;
  repo: string;
  query: string;
  sort: DeploySort;
};

export const DEFAULT_DEPLOYMENT_FILTER: DeploymentFilter = {
  status: 'all',
  environment: '',
  repo: '',
  query: '',
  sort: 'status',
};

export const isDeploymentFiltered = (f: DeploymentFilter) =>
  f.status !== 'all' || f.environment !== '' || f.repo !== '' || f.query !== '';

const searched = (row: DeploymentRow) =>
  [
    row.fullName,
    row.environment,
    row.version.text,
    row.live ? versionOf(row.live).text : '',
  ]
    .join(' ')
    .toLowerCase();

export function filterRows(
  rows: readonly DeploymentRow[],
  f: DeploymentFilter,
): DeploymentRow[] {
  const term = f.query.trim().toLowerCase();
  return rows.filter(
    (row) =>
      // "Most behind" has no place for a distance nobody knows. Left out here,
      // so the counts and options are of the rows the list shows.
      (f.sort !== 'behind' || distance(row) !== undefined) &&
      (f.status === 'all' || row.state === f.status) &&
      (f.environment === '' || row.environment === f.environment) &&
      (f.repo === '' || repoKey(row) === f.repo) &&
      searched(row).includes(term),
  );
}

/** How many rows each status would show under the other filters. */
export function stateCounts(
  rows: readonly DeploymentRow[],
  f: DeploymentFilter,
): Record<DeployState | 'all', number> {
  const kept = filterRows(rows, { ...f, status: 'all' });
  const counts = Object.fromEntries(
    DEPLOY_STATES.map((s) => [s.id, 0]),
  ) as Record<DeployState | 'all', number>;
  counts.all = kept.length;
  for (const row of kept) counts[row.state] += 1;
  return counts;
}

/** The environments the other filters have rows for, and the picked one. */
export function environmentOptions(
  rows: readonly DeploymentRow[],
  f: DeploymentFilter,
): { name: string; count: number }[] {
  const counts = new Map<string, number>();
  if (f.environment) counts.set(f.environment, 0);
  for (const row of filterRows(rows, { ...f, environment: '' }))
    counts.set(row.environment, (counts.get(row.environment) ?? 0) + 1);
  return [...counts]
    .map(([name, count]) => ({ name, count }))
    .sort((a, b) => a.name.localeCompare(b.name));
}

export type RepoOption = {
  key: string;
  fullName: string;
  forge: string;
  count: number;
};

/**
 * The repositories the other filters have rows for, and the picked one though
 * it has none, so the select never goes blank while it applies.
 */
export function repoOptions(
  rows: readonly DeploymentRow[],
  f: DeploymentFilter,
): RepoOption[] {
  const found = new Map<string, RepoOption>();
  const add = ({ forge, fullName }: DeploymentRow, count: number) => {
    const key = repoKey({ forge, fullName });
    const option = found.get(key) ?? { key, fullName, forge, count: 0 };
    option.count += count;
    found.set(key, option);
  };
  const picked = rows.find((row) => repoKey(row) === f.repo);
  if (picked) add(picked, 0);
  for (const row of filterRows(rows, { ...f, repo: '' })) add(row, 1);
  if (f.repo && !found.has(f.repo)) {
    const colon = f.repo.indexOf(':');
    found.set(f.repo, {
      key: f.repo,
      forge: f.repo.slice(0, colon),
      fullName: f.repo.slice(colon + 1),
      count: 0,
    });
  }
  return [...found.values()].sort((a, b) =>
    a.fullName.localeCompare(b.fullName),
  );
}

// The saved filters share the Branches page's group, under keys of their own.
export function deploymentFilterTo(
  f: DeploymentFilter,
): Record<string, string> {
  return {
    deploymentStatus: f.status,
    deploymentEnvironment: f.environment,
    deploymentRepo: f.repo,
    deploymentSearch: f.query,
    deploymentSort: f.sort,
  };
}

export function deploymentFilterFrom(
  saved: Record<string, unknown> | undefined,
): DeploymentFilter {
  const text = (key: string, fallback: string) => {
    const value = saved?.[key];
    return typeof value === 'string' ? value : fallback;
  };
  const known = <T extends string>(
    value: string,
    list: readonly T[],
    fallback: T,
  ) => (list.includes(value as T) ? (value as T) : fallback);
  return {
    status: known<DeploymentFilter['status']>(
      text('deploymentStatus', 'all'),
      ['all', ...DEPLOY_STATES.map((s) => s.id)],
      'all',
    ),
    environment: text('deploymentEnvironment', ''),
    repo: text('deploymentRepo', ''),
    query: text('deploymentSearch', ''),
    sort: known(
      text('deploymentSort', 'status'),
      DEPLOY_SORTS.map((s) => s.value),
      'status',
    ),
  };
}
