/// <reference types="bun" />
import { describe, expect, test } from 'bun:test';
import {
  groupSameTitle,
  mergeBlocker,
  namesUpdate,
  sameTitleSummary,
  type TitledItem,
} from './same-title';
import type { Entry } from './stacks';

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
  const member = (repo: string, ci: string) => ({ item: { repo, ci } });

  test('counts repositories and pull requests, with the worst state', () => {
    const summary = sameTitleSummary([
      member('acme/api', 'success'),
      member('acme/api', 'pending'),
      member('acme/web', 'failure'),
    ]);

    expect(summary).toEqual({
      text: '2 repositories · 3 open · worst check state: failed',
      state: 'failure',
    });
  });

  test.each([
    [['success', 'success'], 'all checks passed', 'success'],
    [['success', 'pending'], 'worst check state: running', 'pending'],
    [['success', 'cancelled'], 'worst check state: cancelled', 'cancelled'],
    [['success', 'none'], 'worst check state: no checks', 'none'],
  ])('says %j as %s', (states, words, state) => {
    const summary = sameTitleSummary(
      states.map((ci, i) => member(`acme/${i}`, ci)),
    );

    expect(summary.text.endsWith(words)).toBe(true);
    expect(summary.state).toBe(state);
  });
});
