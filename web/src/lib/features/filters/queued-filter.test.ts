/// <reference types="bun" />
import { describe, expect, test } from 'bun:test';
import type { FilterableItem } from '#lib/data/filterable-item.js';
import {
  PILL_GROUPS,
  pillGroupOf,
  pillLabel,
  QUICK_FILTERS,
} from '#lib/data/pill-groups.js';
import { matchesQuickFilter } from '#lib/data/row-matching.js';
import { CI_PILL_STATUS, pillCount } from './index.js';

// The Queued quick filter reads the server's queuedOnly fact and holds no copy
// of the rule: Running and Queued split the pending rows between them.
const now = '2026-12-10T10:00:00Z';
const pending = (overrides: Partial<FilterableItem> = {}): FilterableItem => ({
  forge: 'github',
  repo: 'a/app',
  title: 'A pull request',
  createdAt: now,
  updatedAt: now,
  ci: 'pending',
  ...overrides,
});

const queuedRow = pending({ queuedOnly: true });
const runningRow = pending({ queuedOnly: false });
// One check running and one queued: the server says false.
const mixedRow = pending({ queuedOnly: false });

describe('the Queued quick filter', () => {
  test('is a CI pill that follows Running', () => {
    expect(QUICK_FILTERS).toContain('queued');
    expect(pillGroupOf('queued')).toBe('ci');
    expect(pillLabel('queued')).toBe('Queued');
    expect([...PILL_GROUPS.ci]).toEqual([
      'failing',
      'running',
      'queued',
      'passing',
      'cancelled',
      'no-checks',
    ]);
    expect(CI_PILL_STATUS.queued).toBe('queued');
  });

  test('matches a row that only waits for a runner', () => {
    expect(matchesQuickFilter(queuedRow, 'queued')).toBe(true);
  });

  test('does not match a running row, or one with a running and a queued check', () => {
    expect(matchesQuickFilter(runningRow, 'queued')).toBe(false);
    expect(matchesQuickFilter(mixedRow, 'queued')).toBe(false);
  });

  test('a row from a server that sends no queuedOnly reads as running', () => {
    const old = pending();
    expect(matchesQuickFilter(old, 'queued')).toBe(false);
    expect(matchesQuickFilter(old, 'running')).toBe(true);
  });

  test('Running does not match a queued-only row, and still matches the others', () => {
    expect(matchesQuickFilter(queuedRow, 'running')).toBe(false);
    expect(matchesQuickFilter(runningRow, 'running')).toBe(true);
    expect(matchesQuickFilter(mixedRow, 'running')).toBe(true);
  });

  test('a queued row is in no other CI pill', () => {
    for (const pill of ['failing', 'passing', 'cancelled', 'no-checks'])
      expect(matchesQuickFilter(queuedRow, pill)).toBe(false);
  });

  test('counts only queued-only rows, and Running leaves them out', () => {
    const pool = [queuedRow, queuedRow, runningRow, mixedRow];
    expect(pillCount(pool, 'queued')).toBe(2);
    expect(pillCount(pool, 'running')).toBe(2);
  });
});
