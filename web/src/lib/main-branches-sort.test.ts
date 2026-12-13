/// <reference types="bun" />
import { describe, expect, test } from 'bun:test';
import {
  isStale,
  type MainBranch,
  mainSortFrom,
  pageOfRows,
  sortMainBranches,
} from './main-branches';

// The server sends rows unsorted; the page orders them (#2886).

const row = (
  forge: string,
  fullName: string,
  committedAt: string | null | undefined,
  extra: Partial<MainBranch> = {},
) =>
  ({
    forge,
    fullName,
    commit: committedAt === undefined ? null : { committedAt },
    staleSince: null,
    ...extra,
  }) as unknown as MainBranch;

const names = (rows: MainBranch[]) =>
  rows.map((r) => `${r.forge}:${r.fullName}`);

describe('sortMainBranches', () => {
  test('newest commit first, undated rows last, ties by name then forge', () => {
    const rows = [
      row('github', 'o/d', undefined),
      row('github', 'o/c', null),
      row('github', 'o/old-failed', '2026-10-01T01:00:00Z'),
      row('github', 'o/new-passed', '2026-10-03T00:00:00Z'),
      row('forgejo', 'o/tie', '2026-10-02T00:00:00Z'),
      row('github', 'o/tie', '2026-10-02T00:00:00Z'),
      row('github', 'o/a-tie', '2026-10-02T00:00:00Z'),
    ];

    expect(names(sortMainBranches(rows))).toEqual([
      'github:o/new-passed',
      'github:o/a-tie',
      'forgejo:o/tie',
      'github:o/tie',
      'github:o/old-failed',
      'github:o/c',
      'github:o/d',
    ]);
  });

  test('does not reorder the rows it is given', () => {
    const rows = [
      row('github', 'o/b', null),
      row('github', 'o/a', '2026-10-01T00:00:00Z'),
    ];

    sortMainBranches(rows);

    expect(names(rows)).toEqual(['github:o/b', 'github:o/a']);
  });

  test('a commit time that cannot be read counts as undated', () => {
    const rows = [
      row('github', 'o/a', 'nope'),
      row('github', 'o/b', '2026-10-01T00:00:00Z'),
    ];

    expect(names(sortMainBranches(rows))).toEqual(['github:o/b', 'github:o/a']);
  });
});

describe('isStale', () => {
  test('a row with staleSince is stale, one without is not', () => {
    const since = '2026-10-26T09:00:00Z';

    expect(isStale(row('github', 'o/a', null, { staleSince: since }))).toBe(
      true,
    );
    expect(isStale(row('github', 'o/a', null))).toBe(false);
  });
});

describe('sortMainBranches by another order', () => {
  const at = (day: number) => `2026-10-0${day}T00:00:00Z`;

  test('status: failed, running, queued, waiting, the rest, passed, none; newest first within one', () => {
    const rows = [
      row('github', 'o/none', at(9), { status: 'none' }),
      row('github', 'o/passed', at(8), { status: 'passed' }),
      row('github', 'o/unknown', at(7), { status: 'unknown' }),
      row('github', 'o/cancelled', at(6), { status: 'cancelled' }),
      row('github', 'o/held', at(5), { status: 'awaiting_approval' }),
      row('github', 'o/queued', at(4), {
        status: 'running',
        queuedOnly: true,
      }),
      row('github', 'o/running', at(3), { status: 'running' }),
      row('github', 'o/old-failed', at(1), { status: 'failed' }),
      row('github', 'o/new-failed', at(2), { status: 'failed' }),
    ];

    expect(sortMainBranches(rows, 'status').map((r) => r.fullName)).toEqual([
      'o/new-failed',
      'o/old-failed',
      'o/running',
      'o/queued',
      'o/held',
      'o/cancelled',
      'o/unknown',
      'o/passed',
      'o/none',
    ]);
  });

  test('repository: by name whatever the case, then forge', () => {
    const rows = [
      row('github', 'o/zed', at(3)),
      row('github', 'o/Beta', at(1)),
      row('forgejo', 'o/alpha', at(1)),
      row('github', 'o/alpha', at(2)),
    ];

    expect(names(sortMainBranches(rows, 'repo'))).toEqual([
      'forgejo:o/alpha',
      'github:o/alpha',
      'github:o/Beta',
      'github:o/zed',
    ]);
  });

  test('a saved sort the page does not know is the default', () => {
    expect(mainSortFrom('status')).toBe('status');
    expect(mainSortFrom('repo')).toBe('repo');
    expect(mainSortFrom('stars')).toBe('commit');
    expect(mainSortFrom(undefined)).toBe('commit');
  });
});

describe('pageOfRows', () => {
  const rows = Array.from({ length: 23 }, (_, i) => i);

  test('cuts the page asked for', () => {
    expect(pageOfRows(rows, 2, 10)).toEqual({
      page: 2,
      pages: 3,
      rows: rows.slice(10, 20),
    });
  });

  test('a page past the end is the last one, and no rows is one page', () => {
    expect(pageOfRows(rows, 9, 10).page).toBe(3);
    expect(pageOfRows([], 2, 10)).toEqual({ page: 1, pages: 1, rows: [] });
  });
});
