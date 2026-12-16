/// <reference types="bun" />
import { describe, expect, test } from 'bun:test';
import { type MainBranch, pillReportsQueued } from './main-branches';
import { ciPillModel } from './ui/ci-pill-model';

// Right after a merge the row is the server's: its checks all wait, and it
// says queuedOnly, but the page has no job list yet to set reportsQueued.
const row = (extra: object = {}) =>
  ({
    forge: 'github',
    fullName: 'o/r',
    status: 'running',
    checks: { passed: 0, running: 0, waiting: 2, failed: 0 },
    failingJobs: [],
    ...extra,
  }) as unknown as MainBranch;

const word = (b: MainBranch) =>
  ciPillModel({
    cls: 'pending',
    glyph: 'running',
    word: 'Running',
    counts: b.checks,
    reportsQueued: pillReportsQueued(b),
  }).word;

describe('a branch pill before any job list', () => {
  test('reads Queued when the server says the row only waits', () => {
    expect(word(row({ queuedOnly: true }))).toBe('Queued');
  });

  test('reads Running when the server says it started', () => {
    expect(word(row({ queuedOnly: false }))).toBe('Running');
  });

  test('a folded job list wins over the server fact', () => {
    expect(
      pillReportsQueued(row({ queuedOnly: true, reportsQueued: false })),
    ).toBe(false);
  });
});
