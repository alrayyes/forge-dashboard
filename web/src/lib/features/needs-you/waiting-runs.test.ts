import { expect, test } from 'bun:test';
import type { OfflineRunner } from './offline-runners.js';
import {
  isWaitingForRunner,
  runnerHolding,
  waitingRunCount,
  waitingSince,
} from './waiting-runs.js';

const runner = (over: Partial<OfflineRunner> = {}): OfflineRunner => ({
  forge: 'github',
  fullName: 'o/r',
  name: 'demo-runner-1',
  offlineSince: '2026-12-21T06:00:00Z',
  url: 'https://forge.example/o/r/settings/actions/runners',
  noRunnerOnline: true,
  ...over,
});

const row = (over: Record<string, unknown> = {}) => ({
  forge: 'github',
  fullName: 'o/r',
  status: 'running' as const,
  queuedOnly: true,
  commit: { committedAt: '2026-12-21T04:00:00Z' },
  ...over,
});

test('a run that only waits, in a repository with no runner online, waits for the runner', () => {
  expect(isWaitingForRunner(row(), [runner()])).toBe(true);
});

test('a run already going is not waiting for a runner', () => {
  expect(isWaitingForRunner(row({ queuedOnly: false }), [runner()])).toBe(
    false,
  );
});

test('another runner online means the run may still be taken', () => {
  expect(isWaitingForRunner(row(), [runner({ noRunnerOnline: false })])).toBe(
    false,
  );
});

test('a runner of another repository or forge holds nothing here', () => {
  expect(isWaitingForRunner(row(), [runner({ fullName: 'o/other' })])).toBe(
    false,
  );
  expect(isWaitingForRunner(row(), [runner({ forge: 'forgejo' })])).toBe(false);
});

test('the runner holding a repository is the one offline longest', () => {
  const older = runner({ name: 'old', offlineSince: '2026-12-21T01:00:00Z' });

  expect(runnerHolding(row(), [runner(), older])?.name).toBe('old');
});

test('counts the waiting rows of a runner, and none for a runner with company', () => {
  const rows = [
    row(),
    row({ fullName: 'o/other' }),
    row({ queuedOnly: false }),
  ];

  expect(waitingRunCount(runner(), rows)).toBe(1);
  expect(waitingRunCount(runner({ noRunnerOnline: false }), rows)).toBe(0);
});

test('waiting dates from the later of the commit and the first offline read', () => {
  expect(waitingSince(row(), runner())).toBe('2026-12-21T06:00:00Z');
  expect(
    waitingSince(
      row({ commit: { committedAt: '2026-12-21T08:00:00Z' } }),
      runner(),
    ),
  ).toBe('2026-12-21T08:00:00Z');
});
