import { describe, expect, test } from 'bun:test';
import {
  addressOf,
  behindText,
  DEFAULT_DEPLOYMENT_FILTER,
  type DeploymentBranch,
  type DeploymentFilter,
  deploymentFilterFrom,
  deploymentFilterTo,
  environmentOptions,
  filterRows,
  isDeploymentFiltered,
  pillOf,
  repoOptions,
  rowsOf,
  sortRows,
  stateCounts,
  stillOn,
  whenOf,
} from './deployments.js';

const NOW = Date.parse('2026-08-10T12:00:00Z');
const MINUTE = 60_000;
const ago = (minutes: number) => new Date(NOW - minutes * MINUTE).toISOString();
const DAY = 24 * 60;

type Env = NonNullable<DeploymentBranch['environments']>['items'][number];

const dep = (over: Partial<NonNullable<Env['live']>> = {}) => ({
  sha: 'd98f3c2',
  fullSha: 'd98f3c2000000000000000000000000000000000',
  at: ago(35),
  ...over,
});

const env = (over: Partial<Env> = {}): Env => ({
  name: 'production',
  ...over,
});

const branch = (
  fullName: string,
  items: Env[],
  over: Partial<DeploymentBranch> = {},
): DeploymentBranch => ({
  forge: 'github',
  fullName,
  url: `https://example.test/${fullName}`,
  staleSince: null,
  environments: { total: items.length, historyComplete: true, items },
  ...over,
});

const only = (e: Env, over: Partial<DeploymentBranch> = {}) =>
  rowsOf([branch('acme/shop', [e], over)])[0];

const deployed = (over: Partial<Env> = {}) =>
  env({
    live: dep(),
    finished: { ...dep(), state: 'success' },
    ...over,
  });

const failed = (over: Partial<Env> = {}) =>
  env({ finished: { ...dep({ tag: 'v2.5.0' }), state: 'failed' }, ...over });

describe('rowsOf', () => {
  test('one row per repository and environment', () => {
    const rows = rowsOf([
      branch('acme/shop', [deployed(), deployed({ name: 'staging' })]),
      branch('acme/api', [deployed()]),
    ]);
    expect(rows.map((r) => `${r.fullName} ${r.environment}`)).toEqual([
      'acme/shop production',
      'acme/shop staging',
      'acme/api production',
    ]);
  });

  test('a branch with no environments has no rows', () => {
    expect(
      rowsOf([branch('acme/shop', [], { environments: undefined })]),
    ).toEqual([]);
  });

  test('an environment nothing was ever deployed to has no row', () => {
    expect(rowsOf([branch('acme/shop', [env()])])).toEqual([]);
  });

  test.each([
    ['failed', failed()],
    ['approval', env({ attempt: { ...dep(), state: 'approval' } })],
    ['waiting', env({ attempt: { ...dep(), state: 'waiting' } })],
    ['running', env({ attempt: { ...dep(), state: 'running' } })],
    ['deployed', deployed()],
  ] as const)('%s', (state, e) => {
    expect(only(e).state).toBe(state);
  });

  test('shows the attempt under way, not what is live', () => {
    const row = only(
      deployed({ attempt: { ...dep({ tag: 'v3.0.0' }), state: 'running' } }),
    );
    expect(row.version).toEqual({ text: 'v3.0.0', tag: true });
  });

  test('a deployment with no tag is named by its commit', () => {
    expect(only(deployed()).version).toEqual({ text: 'd98f3c2', tag: false });
  });

  test('carries when the row was last read', () => {
    expect(only(deployed(), { staleSince: ago(42) }).staleSince).toBe(ago(42));
  });
});

describe('stillOn', () => {
  const live = dep({ tag: 'v2.4.1' });

  test('names the version still live', () => {
    expect(stillOn(only(failed({ live })))).toEqual({
      version: { text: 'v2.4.1', tag: true },
    });
  });

  test('says nothing was live before, when the history is whole', () => {
    expect(stillOn(only(failed()))).toEqual({
      words: 'nothing live before it',
    });
  });

  test('says how far it looked, when the history is cut off', () => {
    const row = only(failed(), {
      environments: { total: 1, historyComplete: false, items: [failed()] },
    });
    expect(stillOn(row)).toEqual({
      words: 'no earlier success in the last 50 deployments',
    });
  });

  test('says nothing on a deployed row', () => {
    expect(stillOn(only(deployed()))).toBeNull();
  });
});

describe('failedBefore', () => {
  const attempt = { ...dep({ tag: 'v4.1.0' }), state: 'running' as const };
  const finished = {
    ...dep({ tag: 'v4.0.1', at: ago(35) }),
    state: 'failed' as const,
  };

  test('a running row says what failed last', () => {
    expect(only(env({ attempt, finished })).failedBefore).toEqual(finished);
  });

  test('not after a success', () => {
    expect(
      only(env({ attempt, finished: { ...finished, state: 'success' } }))
        .failedBefore,
    ).toBeUndefined();
  });

  test('not on a row that is waiting', () => {
    expect(
      only(env({ attempt: { ...attempt, state: 'waiting' }, finished }))
        .failedBefore,
    ).toBeUndefined();
  });
});

describe('the approval pill', () => {
  test('wears the pause glyph, as the filter pill does', () => {
    expect(pillOf('approval').glyph).toBe('awaiting_approval');
  });
});

describe('behindText', () => {
  test.each([
    [0, 'up to date'],
    [1, '1 commit behind'],
    [9, '9 commits behind'],
    [undefined, null],
  ])('%s behind', (behind, text) => {
    expect(behindText(only(deployed({ behind })))).toBe(text);
  });

  test('says nothing with nothing live', () => {
    expect(behindText(only(failed({ behind: 4 })))).toBeNull();
  });
});

describe('addressOf', () => {
  const live = dep({ address: 'https://shop.example/app' });

  test('shows the live address without its scheme', () => {
    expect(addressOf(only(deployed({ live })))).toEqual({
      href: 'https://shop.example/app',
      text: 'shop.example/app',
    });
  });

  test('shows the host in punycode', () => {
    const e = deployed({ live: dep({ address: 'https://shöp.example' }) });
    expect(addressOf(only(e))?.text).toBe('xn--shp-tna.example');
  });

  test('a failed row keeps the address of the version still live', () => {
    expect(addressOf(only(failed({ live })))?.text).toBe('shop.example/app');
  });

  test('a failed row with nothing live has none', () => {
    const e = failed();
    e.finished = { ...e.finished!, address: 'https://shop.example' };
    expect(addressOf(only(e))).toBeNull();
  });

  test('takes no address that is not http or https', () => {
    const e = deployed({ live: dep({ address: 'javascript:alert(1)' }) });
    expect(addressOf(only(e))).toBeNull();
  });
});

describe('whenOf', () => {
  const when = (e: Env) => whenOf(only(e), NOW, 'UTC');

  test.each([
    [
      failed({ finished: { ...dep({ at: ago(20) }), state: 'failed' } }),
      'failed 20m ago',
    ],
    [deployed({ live: dep({ at: ago(3 * 60) }) }), 'deployed 3h ago'],
    [deployed({ live: dep({ at: ago(0) }) }), 'deployed just now'],
    [
      deployed({ live: dep({ at: '2026-06-12T09:00:00Z' }) }),
      'deployed 12 Jun',
    ],
    [
      env({ attempt: { ...dep({ at: ago(120) }), state: 'approval' } }),
      'waiting for 2h',
    ],
    [
      env({ attempt: { ...dep({ at: ago(6 * DAY) }), state: 'waiting' } }),
      'waiting for 6d',
    ],
    [
      env({ attempt: { ...dep({ at: ago(45 * DAY) }), state: 'waiting' } }),
      'waiting since 26 Jun',
    ],
    [
      env({ attempt: { ...dep({ at: ago(0) }), state: 'waiting' } }),
      'just started waiting',
    ],
    [
      env({ attempt: { ...dep({ at: ago(3) }), state: 'running' } }),
      'started 3m ago',
    ],
    [deployed({ live: dep({ at: undefined }) }), 'deployed'],
  ])('%#: %s', (...[e, text]) => {
    expect(when(e)).toBe(text);
  });
});

describe('pillOf', () => {
  test.each([
    ['failed', 'Failed'],
    ['approval', 'Approval'],
    ['waiting', 'Waiting'],
    ['running', 'Running'],
    ['deployed', 'Deployed'],
  ] as const)('%s reads %s', (state, word) => {
    expect(pillOf(state).word).toBe(word);
  });
});

const list = rowsOf([
  branch('acme/web', [
    deployed({
      name: 'production',
      behind: 14,
      live: dep({ tag: 'v3.1.0', at: ago(2 * DAY) }),
    }),
    deployed({ name: 'demo', live: dep({ tag: 'v3.1.0', at: ago(3 * DAY) }) }),
    env({
      name: 'staging',
      behind: 2,
      live: dep({ sha: '3aa91be' }),
      attempt: { ...dep({ at: ago(3) }), state: 'running' },
    }),
  ]),
  branch('acme/api', [
    failed({
      behind: 9,
      live: dep({ tag: 'v2.4.1' }),
      finished: { ...dep({ tag: 'v2.5.0', at: ago(20) }), state: 'failed' },
    }),
    deployed({ name: 'staging', behind: 0 }),
  ]),
  branch('acme/site', [
    env({
      name: 'production',
      live: dep(),
      behind: 4,
      attempt: { ...dep({ at: ago(120) }), state: 'approval' },
    }),
    env({
      name: 'pages',
      attempt: { ...dep({ at: ago(60) }), state: 'waiting' },
    }),
  ]),
]);
const names = (rows: typeof list) =>
  rows.map((r) => `${r.fullName.slice(5)}/${r.environment}`);
const filter = (over: Partial<DeploymentFilter> = {}): DeploymentFilter => ({
  ...DEFAULT_DEPLOYMENT_FILTER,
  ...over,
});

describe('sortRows', () => {
  test('by status: failed, approval, waiting, running, deployed, newest first', () => {
    expect(names(sortRows(list, 'status'))).toEqual([
      'api/production',
      'site/production',
      'site/pages',
      'web/staging',
      'api/staging',
      'web/production',
      'web/demo',
    ]);
  });

  test('by newest', () => {
    expect(names(sortRows(list, 'newest')).slice(0, 3)).toEqual([
      'web/staging',
      'api/production',
      'api/staging',
    ]);
  });

  test('by most behind, leaving out the unknown', () => {
    const kept = filterRows(list, filter({ sort: 'behind' }));
    expect(names(sortRows(kept, 'behind'))).toEqual([
      'web/production',
      'api/production',
      'site/production',
      'web/staging',
      'api/staging',
    ]);
  });

  test('by repository', () => {
    expect(names(sortRows(list, 'repo'))).toEqual([
      'api/production',
      'api/staging',
      'site/pages',
      'site/production',
      'web/demo',
      'web/production',
      'web/staging',
    ]);
  });
});

describe('filtering', () => {
  test.each([
    [{ status: 'failed' }, ['api/production']],
    [{ environment: 'staging' }, ['web/staging', 'api/staging']],
    [{ repo: 'github:acme/api' }, ['api/production', 'api/staging']],
    [{ query: 'SITE' }, ['site/production', 'site/pages']],
    [{ query: 'demo' }, ['web/demo']],
    [{ query: 'v2.4.1' }, ['api/production']],
    [{ query: 'v2.5' }, ['api/production']],
    [{ query: '3aa91' }, ['web/staging']],
  ] as const)('%o', (over, expected) => {
    expect(names(filterRows(list, filter(over)))).toEqual([...expected]);
  });

  test('counts each status under the other filters', () => {
    expect(
      stateCounts(list, filter({ repo: 'github:acme/api', status: 'failed' })),
    ).toEqual({
      all: 2,
      failed: 1,
      approval: 0,
      waiting: 0,
      running: 0,
      deployed: 1,
    });
  });

  test('offers the environments the other filters have rows for', () => {
    expect(
      environmentOptions(list, filter({ repo: 'github:acme/api' })),
    ).toEqual([
      { name: 'production', count: 1 },
      { name: 'staging', count: 1 },
    ]);
  });

  test('keeps the picked environment on offer with no rows', () => {
    expect(
      environmentOptions(
        list,
        filter({ repo: 'github:acme/api', environment: 'demo' }),
      ),
    ).toContainEqual({ name: 'demo', count: 0 });
  });

  test('offers the repositories, keeping the picked one', () => {
    const options = repoOptions(
      list,
      filter({ environment: 'pages', repo: 'github:acme/api' }),
    );
    expect(options.map((o) => [o.fullName, o.count])).toEqual([
      ['acme/api', 0],
      ['acme/site', 1],
    ]);
  });

  test('keeps a saved repository that has no environments at all', () => {
    const options = repoOptions(list, filter({ repo: 'github:acme/gone' }));
    expect(options).toContainEqual({
      key: 'github:acme/gone',
      forge: 'github',
      fullName: 'acme/gone',
      count: 0,
    });
  });

  test('counts only what Most behind lists', () => {
    const f = filter({ sort: 'behind' });
    const listed = filterRows(list, f);
    expect(listed.length).toBeLessThan(list.length);
    expect(stateCounts(list, f).all).toBe(listed.length);
    const environments = environmentOptions(list, f);
    expect(environments.reduce((n, e) => n + e.count, 0)).toBe(listed.length);
  });

  test('knows when something is filtered', () => {
    expect(isDeploymentFiltered(filter({ sort: 'repo' }))).toBe(false);
    expect(isDeploymentFiltered(filter({ environment: 'demo' }))).toBe(true);
  });
});

describe('the saved copy', () => {
  test('round trips', () => {
    const f = filter({
      status: 'failed',
      environment: 'demo',
      repo: 'github:acme/api',
      query: 'v2',
      sort: 'behind',
    });
    expect(deploymentFilterFrom(deploymentFilterTo(f))).toEqual(f);
  });

  test('drops what it does not know', () => {
    expect(
      deploymentFilterFrom({
        deploymentStatus: 'nope',
        deploymentSort: 'nope',
      }),
    ).toEqual(DEFAULT_DEPLOYMENT_FILTER);
  });
});
