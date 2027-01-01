/// <reference types="bun" />
import { describe, expect, test } from 'bun:test';
import {
  branchNavCount,
  countMainBranches,
  MAIN_BRANCH_STATUSES,
  type MainBranchCounts,
  type MainBranchStatus,
  statusCount,
} from './main-branches';
import { pillParts } from './shell/nav-labels';

// The Branches nav pill and the Main branches page chips are two readings of
// one tally. The page reads /api/v1/main-branches on its own timer and the pill
// reads the dashboard snapshot on another, so a branch that went from running
// to failed between the two showed on the page first. The page now hands the
// pill its own counts, drawn through this one function.
// https://github.com/alrayyes/forge-dashboard/issues/2579

const counts: MainBranchCounts = {
  total: 76,
  failed: 2,
  passed: 64,
  running: 4,
  queued: 0,
  cancelled: 0,
  awaitingApproval: 0,
  unknown: 2,
  none: 6,
};

describe('branchNavCount', () => {
  // The page files these under Queued, so the pill may not call them running.
  test('a queued branch is queued, not running', () => {
    const nav = branchNavCount(
      countMainBranches([{ status: 'running', queuedOnly: true }]),
    );

    expect(nav.queued).toBe(1);
    expect(nav.running).toBe(0);
    expect(pillParts(nav).map((p) => p.words)).toEqual(['queued']);
  });

  // The failed icon turns while a failed branch still has jobs going (#8599).
  test('counts the failed branches that still have checks going', () => {
    const checks = {
      passed: 1,
      skipped: 0,
      running: 0,
      waiting: 0,
      failed: 1,
      unknown: 0,
    };
    const nav = branchNavCount(
      countMainBranches([
        { status: 'failed', checks: { ...checks, running: 1 } },
        { status: 'failed', checks: { ...checks, waiting: 2 } },
        { status: 'failed', checks },
        { status: 'running', checks: { ...checks, failed: 0, running: 1 } },
      ]),
    );

    expect(nav.failed).toBe(3);
    expect(nav.failedRunning).toBe(2);
  });

  // The queued icon turns once a queued branch has finished a job (#9047).
  test('counts the queued branches that are part way through', () => {
    const checks = {
      passed: 0,
      skipped: 0,
      running: 0,
      waiting: 1,
      failed: 0,
      unknown: 0,
    };
    const nav = branchNavCount(
      countMainBranches([
        { status: 'running', queuedOnly: true, checks },
        {
          status: 'running',
          queuedOnly: true,
          checks: { ...checks, passed: 2 },
        },
        {
          status: 'running',
          queuedOnly: true,
          checks: { ...checks, passed: 2, skipped: 2 },
        },
      ]),
    );

    expect(nav.queued).toBe(3);
    expect(nav.queuedStarted).toBe(1);
  });

  test('carries every chip of the page into the pill', () => {
    expect(branchNavCount(counts)).toEqual({
      total: 76,
      failed: 2,
      passed: 64,
      running: 4,
      queued: 0,
      none: 6,
      awaitingApproval: 0,
      unknown: 2,
      cancelled: 0,
    });
  });
});

describe('a row and the pills that count it', () => {
  // A rerun leaves a row read mid-run: one failing row among passed ones. The
  // nav pill, the page's Failed chip and the row's own status are one fact.
  const rows = [
    { status: 'failed' },
    { status: 'passed' },
    { status: 'running' },
  ] as const;

  test('the nav pill and the page chip count the failed row alike', () => {
    const tally = countMainBranches(rows);

    expect(branchNavCount(tally).failed).toBe(statusCount(tally, 'failed'));
  });

  test('both count exactly the rows whose status is failed', () => {
    const tally = countMainBranches(rows);

    expect(branchNavCount(tally).failed).toBe(
      rows.filter((r) => r.status === 'failed').length,
    );
  });
});

// A status the page can filter by has to land in a part of the pill, or the
// parts stop adding up to the total (#2024, #3958).
describe('every status the page filters by is a part of the pill', () => {
  const statuses = MAIN_BRANCH_STATUSES.filter(
    (s): s is MainBranchStatus => s !== 'all',
  );

  test('one branch of each status: the parts add up to the total', () => {
    const tally = countMainBranches(statuses.map((status) => ({ status })));
    const nav = branchNavCount(tally);
    const parts = pillParts(nav);

    expect(nav.total).toBe(statuses.length);
    expect(parts.reduce((n, p) => n + p.n, 0)).toBe(nav.total);
  });

  for (const status of statuses) {
    test(`a ${status} branch is drawn in the pill`, () => {
      const nav = branchNavCount(countMainBranches([{ status }]));

      expect(pillParts(nav).reduce((n, p) => n + p.n, 0)).toBe(1);
    });
  }
});
