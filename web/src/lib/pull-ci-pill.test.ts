/// <reference types="bun" />
import { describe, expect, test } from 'bun:test';
import type { PullRequestItem } from './data/wire';
import { pullCiPill } from './pull-ci-pill';

// A held run draws Approval only when nothing else failed (#9196).
// https://github.com/alrayyes/forge-dashboard/issues/9196
const item = (failingCi: boolean, failed: number) =>
  ({
    ci: 'failure',
    failingCi,
    runAwaitingApproval: 'waiting',
    checks: { passed: 0, running: 0, waiting: 0, failed, held: 1 },
  }) as unknown as PullRequestItem;

const jobs = {
  passed: 0,
  skipped: 0,
  running: 0,
  waiting: 0,
  failed: 0,
  unknown: 0,
  cancelled: 0,
  held: 1,
  notStarted: 0,
};

const fold = (over: Partial<typeof jobs>) => ({
  ci: 'failure' as const,
  awaiting: true,
  counts: { ...jobs, ...over },
});

describe('pullCiPill with a held run', () => {
  test('says Failed beside a job that failed', () => {
    const { model, awaiting } = pullCiPill(item(true, 1));

    expect(model.word).toBe('Failed');
    expect(model.classes).not.toContain('awaiting');
    expect(awaiting).toBe(false);
  });

  test('says Approval when nothing failed', () => {
    expect(pullCiPill(item(false, 0)).model.word).toBe('Approval');
  });

  test.each([
    ['failed', { failed: 1 }, 'Failed'],
    ['was cancelled', { cancelled: 1 }, 'Failed'],
    ['failed with another running', { failed: 1, running: 1 }, 'Failing'],
    ['neither', {}, 'Approval'],
  ])('reads the live jobs: a job %s', (_, over, word) => {
    expect(pullCiPill(item(false, 0), fold(over)).model.word).toBe(word);
  });
});
