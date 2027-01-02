/// <reference types="bun" />
import { describe, expect, test } from 'bun:test';
import { factsOf } from './data/check-facts-fixture';
import type { Check } from './data/pipeline-checks';
import {
  countMainBranches,
  type MainBranch,
  withLiveJobs,
  withSnapshotRuns,
} from './main-branches';

const jobs = (...states: string[]): Check[] =>
  states.map((state, i) => ({
    name: `job ${i}`,
    url: `https://forge.example/run/${i}`,
    ...factsOf(state),
  }));

const row = (checks: Check[]) =>
  ({
    forge: 'github',
    fullName: 'o/r',
    status: 'running',
    checks: { passed: 0, running: 0, waiting: 1, failed: 0 },
    failingJobs: [],
    runs: [{ checks }],
  }) as unknown as MainBranch;

// A branch row may say Queued only when a job list says so (#6293).
describe('a branch row reportsQueued', () => {
  test('is read from the snapshot runs', () => {
    const [read] = withSnapshotRuns([row(jobs('success', 'queued'))]);

    expect(read.reportsQueued).toBe(true);
  });

  test('is dropped when the live list has the job running', () => {
    const snapshot = withSnapshotRuns([row(jobs('queued'))]);
    const [read] = withLiveJobs(
      snapshot,
      new Map([['github:o/r', jobs('running')]]),
    );

    expect(read.reportsQueued).toBeUndefined();
  });

  test('stays queued when a job passes and the rest wait (#9047)', () => {
    const snapshot = withSnapshotRuns([
      { ...row(jobs('queued', 'queued')), queuedOnly: true },
    ]);
    const [read] = withLiveJobs(
      snapshot,
      new Map([['github:o/r', jobs('success', 'queued')]]),
    );

    expect(read.queuedOnly).toBe(true);
  });

  // The server said Running; the list has since moved on. The pill says Queued,
  // so the filter and the menu pill have to file the row there too.
  test('a row the server called running is queued once the live list says so', () => {
    const snapshot = [{ ...row(jobs('running', 'queued')), queuedOnly: false }];
    const [read] = withLiveJobs(
      snapshot,
      new Map([['github:o/r', jobs('success', 'queued')]]),
    );

    expect(read.queuedOnly).toBe(true);
    expect(countMainBranches([read]).queued).toBe(1);
  });

  test('the snapshot runs file the row as its pill reads it', () => {
    const [read] = withSnapshotRuns([
      { ...row(jobs('success', 'queued')), queuedOnly: false },
    ]);

    expect(read.queuedOnly).toBe(true);
  });

  test('is not set without a job list', () => {
    const [read] = withSnapshotRuns([row([])]);

    expect(read.reportsQueued).toBeUndefined();
  });
});
