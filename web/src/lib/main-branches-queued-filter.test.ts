/// <reference types="bun" />
import { describe, expect, test } from 'bun:test';
import { factsOf } from './data/check-facts-fixture';
import {
  applyFilter,
  branchNavCount,
  countMainBranches,
  DEFAULT_FILTER,
  filterFromState,
  type MainBranch,
  offeredStatuses,
  statusCount,
  withLiveJobs,
} from './main-branches';

// The Branches Status filter has a Running pill, so it gets a Queued one that
// reads the row's queuedOnly and splits the running rows between the two.
const branch = (name: string, extra: object = {}) =>
  ({
    forge: 'github',
    fullName: `o/${name}`,
    status: 'running',
    checks: { passed: 0, running: 0, waiting: 1, failed: 0 },
    failingJobs: [],
    ...extra,
  }) as unknown as MainBranch;

const queued = branch('queued', { queuedOnly: true });
const running = branch('running', { queuedOnly: false });
const old = branch('old');
const passed = branch('passed', { status: 'passed' });
const rows = [queued, running, old, passed];

describe('the Queued branch status', () => {
  test('keeps only queued-only rows, and Running leaves them out', () => {
    const names = (status: 'queued' | 'running') =>
      applyFilter(rows, { ...DEFAULT_FILTER, status }).map((b) => b.fullName);

    expect(names('queued')).toEqual(['o/queued']);
    expect(names('running')).toEqual(['o/running', 'o/old']);
  });

  test('is counted apart, and the counts still add up to the total', () => {
    const counts = countMainBranches(rows);

    expect([counts.queued, counts.running, counts.passed]).toEqual([1, 2, 1]);
    expect(statusCount(counts, 'queued')).toBe(1);
    expect(counts.queued + counts.running + counts.passed).toBe(counts.total);
  });

  test('is offered only while a row is queued, or it is the pick', () => {
    expect(offeredStatuses([running], DEFAULT_FILTER).has('queued')).toBe(
      false,
    );
    expect(offeredStatuses([queued], DEFAULT_FILTER).has('queued')).toBe(true);
    expect(
      offeredStatuses([running], { ...DEFAULT_FILTER, status: 'queued' }).has(
        'queued',
      ),
    ).toBe(true);
  });

  test('a saved queued pick is read back, a stale value is all', () => {
    expect(filterFromState({ status: 'queued' }).status).toBe('queued');
    expect(filterFromState({ status: 'waiting' }).status).toBe('all');
  });

  test('the nav pill counts queued rows as the filters do', () => {
    const tally = countMainBranches(rows);
    const nav = branchNavCount(tally);

    expect(nav.running).toBe(statusCount(tally, 'running'));
    expect(nav.queued).toBe(statusCount(tally, 'queued'));
  });

  const jobs = (state: string) => [
    { name: 'job', url: 'https://forge.example/run/1', ...factsOf(state) },
  ];

  test('a live job list that has a job running drops the queued fact', () => {
    const live = (state: string) =>
      withLiveJobs([queued], new Map([['github:o/queued', jobs(state)]]))[0];

    expect(live('queued').queuedOnly).toBe(true);
    expect(live('running').queuedOnly).toBe(false);
  });

  test('a live list with a failed job beside the queued one drops it', () => {
    const [row] = withLiveJobs(
      [queued],
      new Map([
        [
          'github:o/queued',
          [{ ...jobs('failure')[0], name: 'lint' }, ...jobs('queued')],
        ],
      ]),
    );

    expect(row.queuedOnly).toBe(false);
  });
});
