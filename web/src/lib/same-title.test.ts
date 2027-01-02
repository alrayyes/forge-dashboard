/// <reference types="bun" />
import { afterEach, describe, expect, test } from 'bun:test';
import type { Entry } from './data/stacks';
import type { PullRequestItem } from './data/wire';
import { setLiveFolds } from './live-folds';
import { pullCiPill } from './pull-ci-pill';
import {
  groupSameTitle,
  mergeBlocker,
  namesUpdate,
  sameTitleSummary,
  type TitledItem,
} from './same-title';

const pr = (repo: string, over: Partial<TitledItem> = {}): TitledItem => ({
  forge: 'github',
  repo,
  number: 1,
  title: 'chore(deps): update dependency vite to v8.1.0',
  author: 'renovate[bot]',
  ...over,
});

const singles = (...items: TitledItem[]): Entry<TitledItem>[] =>
  items.map((item) => ({ kind: 'single', item }));

const shape = (entries: Entry<TitledItem>[]) =>
  entries.map((entry) =>
    entry.kind === 'single'
      ? entry.item.repo
      : `${entry.kind}:${entry.members.map((m) => m.item.repo).join(',')}`,
  );

describe('namesUpdate', () => {
  test.each([
    'chore(deps): update dependency vite to v8.1.0',
    'Bump lodash from 4.17.20 to 4.17.21',
    'chore(deps): update actions/checkout action to v5',
    'chore(deps): update node docker digest to 1f2e3d4',
  ])('%s names one', (title) => {
    expect(namesUpdate(title)).toBe(true);
  });

  test.each([
    'chore(deps): update all non-major dependencies (group with 3 updates)',
    'Bump the npm group across 1 directory with 4 updates',
    'Bump the minor group with 2.0 updates',
    'chore(deps): lock file maintenance',
    'fix(deps): update dependencies',
  ])('%s names none', (title) => {
    expect(namesUpdate(title)).toBe(false);
  });
});

describe('groupSameTitle', () => {
  test('gathers one bot title across repositories where the first one sat', () => {
    const other = pr('acme/infra', {
      title: 'chore(deps): update dependency typescript to v6.1.2',
    });

    const out = groupSameTitle(
      singles(other, pr('acme/api'), pr('acme/tools'), pr('acme/web')),
    );

    expect(shape(out)).toEqual([
      'acme/infra',
      'same-title:acme/api,acme/tools,acme/web',
    ]);
  });

  test('reads a bot the same with and without its [bot] suffix', () => {
    const out = groupSameTitle(
      singles(pr('acme/api'), pr('acme/web', { author: 'renovate' })),
    );

    expect(shape(out)).toEqual(['same-title:acme/api,acme/web']);
  });

  test.each([
    ['forge', { forge: 'forgejo' }],
    ['bot', { author: 'dependabot[bot]' }],
    ['title', { title: 'chore(deps): update dependency vite to v8.1.1' }],
  ])('keeps a different %s apart', (_, over) => {
    const out = groupSameTitle(singles(pr('acme/api'), pr('acme/web', over)));

    expect(shape(out)).toEqual(['acme/api', 'acme/web']);
  });

  test('needs two repositories', () => {
    const out = groupSameTitle(
      singles(pr('acme/api'), pr('acme/api', { number: 2 })),
    );

    expect(shape(out)).toEqual(['acme/api', 'acme/api']);
  });

  test('leaves a title naming no version alone', () => {
    const title = 'chore(deps): lock file maintenance';

    const out = groupSameTitle(
      singles(pr('acme/api', { title }), pr('acme/web', { title })),
    );

    expect(shape(out)).toEqual(['acme/api', 'acme/web']);
  });

  test('leaves a stack as it is', () => {
    const stack: Entry<TitledItem> = {
      kind: 'stack',
      members: [{ item: pr('acme/api'), matched: true }],
    };

    const out = groupSameTitle([stack, ...singles(pr('acme/web'))]);

    expect(out).toEqual([stack, ...singles(pr('acme/web'))]);
  });
});

const open = { kind: 'open' as const, id: 'm', press: () => {} };

const green = { ci: 'success', headSha: 'a1' };

describe('mergeBlocker', () => {
  // The registry is module state, shared by every test file in this process.
  afterEach(() => setLiveFolds(new Map()));

  test('leaves out a pull request with no commit to merge at', () => {
    expect(mergeBlocker({ ci: 'success' }, open)).toBe('no commit to merge at');
  });

  test('lets a green pull request with a Merge through', () => {
    expect(mergeBlocker(green, open)).toBeNull();
  });

  test.each([
    ['pending', 'checks running'],
    ['failure', 'checks failed'],
    ['cancelled', 'checks cancelled'],
    ['none', 'no checks'],
  ])('leaves out %s checks, and says so', (ci, reason) => {
    expect(mergeBlocker({ ci, headSha: 'a1' }, open)).toBe(reason);
  });

  test('says queued checks are queued', () => {
    const item = { ci: 'pending', queuedOnly: true, headSha: 'a1' };

    expect(mergeBlocker(item, open)).toBe('checks queued');
  });

  test.each([
    { snapshot: false, running: 0, waiting: 1, reason: 'checks queued' },
    { snapshot: true, running: 1, waiting: 0, reason: 'checks running' },
  ])('takes $reason from the live jobs over the snapshot', (live) => {
    const item = {
      forge: 'github',
      repo: 'acme/api',
      number: 1,
      ci: 'pending',
      queuedOnly: live.snapshot,
      headSha: 'a1',
    };
    const counts = {
      passed: 0,
      skipped: 0,
      running: live.running,
      waiting: live.waiting,
      failed: 0,
      unknown: 0,
      cancelled: 0,
      held: 0,
      notStarted: 0,
    };

    setLiveFolds(
      new Map([
        [
          'github:acme/api#1',
          { ci: 'pending', awaiting: false, reportsQueued: true, counts },
        ],
      ]),
    );

    expect(mergeBlocker(item, open)).toBe(live.reason);
  });

  test('gives a locked Merge the reason it is locked for', () => {
    const offer = { kind: 'locked' as const, reason: 'Behind main.' };

    expect(mergeBlocker(green, offer)).toBe('Behind main.');
  });

  test('gives a waiting Merge its words', () => {
    const offer = { kind: 'wait' as const, words: 'Waiting for review' };

    expect(mergeBlocker(green, offer)).toBe('Waiting for review');
  });

  test('leaves out a pull request with no Merge', () => {
    expect(mergeBlocker(green, null)).toBe("can't be merged now");
  });

  test('leaves out one already merging', () => {
    const offer = { kind: 'merging' as const, id: 'm' };

    expect(mergeBlocker(green, offer)).toBe('already merging');
  });
});

describe('sameTitleSummary', () => {
  type State = { ci: string } & Partial<PullRequestItem>;
  const QUEUED: State = {
    ci: 'pending',
    queuedOnly: true,
    checks: { passed: 0, running: 0, waiting: 2, failed: 0 },
  };
  const RUNNING: State = {
    ci: 'pending',
    checks: { passed: 0, running: 1, waiting: 1, failed: 0 },
  };
  const FAILING: State = {
    ci: 'failure',
    checks: { passed: 0, running: 1, waiting: 0, failed: 1 },
  };
  const HELD: State = {
    ci: 'failure',
    failingCi: false,
    runAwaitingApproval: 'waiting',
  };

  // Each member carries the pill its own row is drawn with.
  const member = (repo: string, state: State) => ({
    item: { repo },
    row: { ci: { model: pullCiPill(state as PullRequestItem).model } },
  });

  const summaryOf = (...states: State[]) =>
    sameTitleSummary(states.map((state, i) => member(`acme/${i}`, state)));

  test('counts repositories and pull requests, with the worst state', () => {
    const summary = sameTitleSummary([
      member('acme/api', { ci: 'success' }),
      member('acme/api', { ci: 'pending' }),
      member('acme/web', { ci: 'failure' }),
    ]);

    expect(summary.text).toBe(
      '2 repositories · 3 open · worst check state: failed',
    );
    expect(summary.pill.word).toBe('Failed');
  });

  test.each<[string, State[], string, string]>([
    ['all green', [{ ci: 'success' }], 'all checks passed', 'Passed'],
    ['queued', [{ ci: 'success' }, QUEUED], 'queued', 'Queued'],
    ['one running', [QUEUED, RUNNING], 'running', 'Running'],
    ['failing', [RUNNING, FAILING], 'failing', 'Failing'],
    ['failed beside failing', [FAILING, { ci: 'failure' }], 'failed', 'Failed'],
    ['held', [HELD, { ci: 'success' }], 'waiting for approval', 'Approval'],
    ['cancelled', [{ ci: 'cancelled' }], 'cancelled', 'Cancelled'],
    [
      'no checks',
      [{ ci: 'none' }, { ci: 'success' }],
      'no checks',
      'No checks',
    ],
  ])('says %s as its rows do', (_, states, words, word) => {
    const summary = summaryOf(...states);

    expect(summary.text.endsWith(words)).toBe(true);
    expect(summary.pill.word).toBe(word);
  });

  test('draws the queued pill in its colour, with no count', () => {
    const { pill } = summaryOf(QUEUED, QUEUED);

    expect(pill.classes).toBe('ci-pill pending queued');
    expect(pill.glyph).toBe('queued');
    expect(pill.count).toBe('');
    expect(pill.fill).toBeUndefined();
    expect(pill.tally).toBeUndefined();
    expect(pill.name).toBe('Queued');
  });
});
