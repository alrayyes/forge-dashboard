import { afterEach, describe, expect, test } from 'bun:test';
import { effectiveCiOf, setLiveFolds } from './live-folds';
import type { PullRequestFold } from './pr-fold';

const jobs = {
  passed: 0,
  skipped: 0,
  running: 0,
  waiting: 0,
  failed: 0,
  unknown: 0,
  cancelled: 0,
  held: 0,
  notStarted: 0,
};

const fold = (
  ci: PullRequestFold['ci'],
  over: Partial<PullRequestFold> = {},
): PullRequestFold => ({
  ci,
  awaiting: false,
  counts: { ...jobs },
  ...over,
});

const item = (over: Record<string, unknown> = {}) => ({
  forge: 'github',
  repo: 'acme/app',
  number: 7,
  ci: 'pending',
  ...over,
});

const KEY = 'github:acme/app#7';

// The registry is module state, shared by every test file in this process.
afterEach(() => setLiveFolds(new Map()));

describe('effectiveCiOf', () => {
  test('reads the snapshot when no fold is held', () => {
    expect(effectiveCiOf(item({ ci: 'pending' })).status).toBe('pending');
  });

  test('reads the fold held for the row over its snapshot', () => {
    setLiveFolds(new Map([[KEY, fold('success')]]));
    const got = effectiveCiOf(item({ ci: 'pending' }));
    expect(got.status).toBe('success');
    expect(got.live).toBe(true);
  });

  test("ignores another row's fold", () => {
    setLiveFolds(new Map([['github:acme/app#8', fold('success')]]));
    expect(effectiveCiOf(item()).status).toBe('pending');
  });

  test('falls back to the snapshot when the folds are deleted', () => {
    setLiveFolds(new Map([[KEY, fold('success')]]));
    setLiveFolds(new Map());
    const got = effectiveCiOf(item());
    expect(got.status).toBe('pending');
    expect(got.live).toBe(false);
  });

  test('ignores a fold the snapshot has passed (#8087)', () => {
    setLiveFolds(new Map([[KEY, fold('pending', { snapshotCi: 'pending' })]]));
    expect(effectiveCiOf(item({ ci: 'success' })).status).toBe('success');
  });

  test('ignores a kept fold over an older snapshot (#7713)', () => {
    setLiveFolds(
      new Map([[KEY, fold('success', { snapshot: 'failure|null' })]]),
    );
    expect(effectiveCiOf(item({ ci: 'pending' })).status).toBe('pending');
  });
});
