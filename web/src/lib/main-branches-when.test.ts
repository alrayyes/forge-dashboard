import { describe, expect, test } from 'bun:test';
import type { Check } from './data/pipeline-checks';
import { branchTimes, type MainBranch, withLiveJobs } from './main-branches';

const committed = '2026-01-01T10:00:00Z';
const finished = '2026-01-01T10:05:00Z';

const row = (
  status: MainBranch['status'],
  checks: Partial<MainBranch['checks']> = {},
): MainBranch =>
  ({
    forge: 'github',
    fullName: 'o/r',
    status,
    checks: { passed: 1, running: 0, waiting: 0, failed: 0, ...checks },
    failingJobs: [],
    commit: { sha: 'abc', subject: 's', committedAt: committed },
    finishedAt: finished,
  }) as unknown as MainBranch;

describe('branchTimes', () => {
  test.each(['running', 'waiting'] as const)(
    'a failed branch with a check %s has not finished',
    (kind) => {
      expect(branchTimes(row('failed', { failed: 1, [kind]: 1 }))).toEqual({
        unfinished: true,
        committed,
        finished: null,
      });
    },
  );

  test('a running branch has not finished', () => {
    expect(branchTimes(row('running')).finished).toBeNull();
  });

  test('a branch with everything done has finished', () => {
    expect(branchTimes(row('failed', { failed: 1 }))).toEqual({
      unfinished: false,
      committed,
      finished,
    });
  });

  test('a row with no check counts still shows its finish time', () => {
    const bare = {
      ...row('failed'),
      checks: undefined,
    } as unknown as MainBranch;

    expect(branchTimes(bare)).toEqual({
      unfinished: false,
      committed,
      finished,
    });
  });

  test('jobs the page folds itself take the finish time away', () => {
    const jobs = [
      { name: 'a', status: 'completed', conclusion: 'failure' },
      { name: 'b', status: 'in_progress' },
    ] as Check[];
    const [folded] = withLiveJobs(
      [row('passed')],
      new Map([['github:o/r', jobs]]),
    );

    expect(folded?.status).toBe('failed');
    expect(branchTimes(folded as MainBranch).finished).toBeNull();
  });
});
