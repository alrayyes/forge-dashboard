/// <reference types="bun" />
import { afterEach, describe, expect, test } from 'bun:test';
import { type FilterableItem, matchesQuickFilter, pillCount } from './filters';
import { setLiveFolds } from './live-folds';
import type { PullRequestFold } from './pr-fold';

// The quick filters and the menu counts read the same effective CI as the
// row's pill: a watched row's live fold wins over its snapshot (#8114).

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

const row = (over: Partial<FilterableItem> = {}): FilterableItem => ({
  forge: 'github',
  repo: 'acme/app',
  number: 7,
  title: 'A pull request',
  createdAt: '2026-12-10T10:00:00Z',
  updatedAt: '2026-12-10T10:00:00Z',
  ci: 'pending',
  ...over,
});

const watch = (f: PullRequestFold | null) =>
  setLiveFolds(f ? new Map([['github:acme/app#7', f]]) : new Map());

const says = (item: FilterableItem) =>
  (
    [
      'failing',
      'running',
      'queued',
      'passing',
      'cancelled',
      'no-checks',
    ] as const
  ).filter((pill) => matchesQuickFilter(item, pill));

afterEach(() => setLiveFolds(new Map()));

describe('the quick filters read the effective CI', () => {
  test('a fold that says passed beats a snapshot that says running', () => {
    watch(fold('success'));
    expect(says(row({ ci: 'pending' }))).toEqual(['passing']);
  });

  test('a fold that says passed beats a snapshot that says queued', () => {
    watch(fold('success'));
    expect(says(row({ ci: 'pending', queuedOnly: true }))).toEqual(['passing']);
  });

  test('a fold that says running beats a snapshot that says passed', () => {
    watch(fold('pending'));
    expect(says(row({ ci: 'success' }))).toEqual(['running']);
  });

  test('a fold that says failed lists the row under Failing', () => {
    watch(fold('failure', { counts: { ...jobs, failed: 1 } }));
    expect(says(row({ ci: 'pending' }))).toEqual(['failing']);
  });

  test('a fold held for approval is running, not failing', () => {
    watch(fold('failure', { awaiting: true }));
    expect(says(row({ ci: 'failure', failingCi: true }))).toEqual(['running']);
  });

  test('a failed row stays under Failing while its jobs say failed', () => {
    const failed = row({ ci: 'failure' });
    watch(fold('failure', { counts: { ...jobs, passed: 4, failed: 1 } }));
    expect(says(failed)).toEqual(['failing']);
    watch(null);
    expect(says(failed)).toEqual(['failing']);
  });

  test('a failed snapshot leaves Failing when its watched jobs all say cancelled', () => {
    const failed = row({ ci: 'failure' });
    watch(fold('cancelled', { counts: { ...jobs, cancelled: 1 } }));
    expect(says(failed)).toEqual(['cancelled']);
  });

  test('a fold that says cancelled lists the row under Cancelled', () => {
    watch(fold('cancelled'));
    expect(says(row({ ci: 'success' }))).toEqual(['cancelled']);
  });

  test('a fold of queued jobs lists the row under Queued', () => {
    watch(
      fold('pending', {
        reportsQueued: true,
        counts: { ...jobs, waiting: 2 },
      }),
    );
    expect(says(row({ ci: 'pending', queuedOnly: false }))).toEqual(['queued']);
  });

  test('a fold over a snapshot with no checks takes the row out of No checks', () => {
    const none = row({ ci: 'none' });
    expect(says(none)).toEqual(['no-checks']);
    watch(fold('pending'));
    expect(says(none)).toEqual(['running']);
    watch(fold('success'));
    expect(says(none)).toEqual(['passing']);
    watch(null);
    expect(says(none)).toEqual(['no-checks']);
  });

  test("another row's fold changes nothing", () => {
    setLiveFolds(new Map([['github:acme/app#8', fold('success')]]));
    expect(says(row({ ci: 'pending' }))).toEqual(['running']);
  });

  test('a fold the snapshot has passed changes nothing (#8087)', () => {
    watch(fold('pending', { snapshotCi: 'pending' }));
    expect(says(row({ ci: 'success' }))).toEqual(['passing']);
  });

  test('deleting the fold sends the filters back to the snapshot', () => {
    watch(fold('success'));
    expect(says(row({ ci: 'pending' }))).toEqual(['passing']);
    watch(null);
    expect(says(row({ ci: 'pending' }))).toEqual(['running']);
  });
});

describe('the filter pill counts read the effective CI', () => {
  test('a count moves with the fold, as the row does', () => {
    const pool = [row({ ci: 'pending' }), row({ ci: 'pending', number: 9 })];
    expect(pillCount(pool, 'passing')).toBe(0);
    expect(pillCount(pool, 'running')).toBe(2);
    watch(fold('success'));
    expect(pillCount(pool, 'passing')).toBe(1);
    expect(pillCount(pool, 'running')).toBe(1);
  });
});
