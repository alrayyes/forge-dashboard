/// <reference types="bun" />
import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import { resetForgeCapabilities } from './data/forges';
import { teachShippedForges } from './data/forges-fixture';
import {
  branchChoiceGroups,
  chipCounts,
  DEFAULT_FILTER,
  type MainBranch,
  type MainBranchFilter,
} from './main-branches';

beforeEach(teachShippedForges);
afterEach(resetForgeCapabilities);

const daysAgo = (days: number) =>
  new Date(Date.now() - days * 86_400_000).toISOString();

const row = (over: Record<string, unknown> = {}) =>
  ({
    forge: 'github',
    status: 'passed',
    fullName: 'o/app',
    branch: 'main',
    failingJobs: [],
    commit: { author: 'somebody', committedAt: daysAgo(60) },
    packageTypes: ['npm'],
    ...over,
  }) as unknown as MainBranch;

const groups = (rows: MainBranch[], pick: Partial<MainBranchFilter> = {}) => {
  const filter = { ...DEFAULT_FILTER, ...pick };
  return branchChoiceGroups(rows, filter, chipCounts(rows, filter));
};

describe('branchChoiceGroups', () => {
  const two = [
    row({ status: 'failed', packageTypes: ['docker'] }),
    row({
      forge: 'forgejo',
      commit: { author: 'somebody', committedAt: daysAgo(10) },
    }),
  ];

  test('shows nothing while the rows differ', () => {
    const g = groups(two);
    expect([g.status.shared, g.forge.shared, g.package.shared]).toEqual([
      undefined,
      undefined,
      undefined,
    ]);
    expect(g.committed).toBe('');
  });

  test('names what the rows left by another filter have in common', () => {
    const g = groups(two, { status: 'passed' });
    expect(g.forge.shared).toBe('forgejo');
    expect(g.package.shared).toBe('npm');
    expect(g.committed).toBe('43200');
    // The group that was picked in stays the pick's.
    expect(g.status.shared).toBeUndefined();
    expect(g.status.pressed('passed')).toBe(true);
  });

  // Every forge set up has a pill, so the one all rows are on is shown (#6171).
  test('names the one forge every row is on', () => {
    expect(groups([row(), row()]).forge.shared).toBe('github');
  });

  test('leaves a picked date range alone', () => {
    expect(groups(two, { committed: '43200' }).committed).toBe('');
  });

  test('names no alerts choice while an alert list is unread', () => {
    const unread = two.map((b) => ({ ...b, alertsUnread: true }));
    expect(groups(unread).advisories.shared).toBeUndefined();
    const read = two.map((b) => ({ ...b, alertsUnread: false }));
    expect(groups(read).advisories.shared).toBe('unknown');
  });

  test('shows nothing without rows', () => {
    const g = groups(two, { query: 'no such repository' });
    expect([g.status.shared, g.release.shared, g.advisories.shared]).toEqual([
      undefined,
      undefined,
      undefined,
    ]);
  });
});
