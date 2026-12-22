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

test('the commit counts as later when its offset puts it after the offline read', () => {
  // 05:00 at -03:00 is 08:00 UTC, which the text sorts before 06:00Z.
  const committedAt = '2026-12-21T05:00:00-03:00';

  expect(waitingSince(row({ commit: { committedAt } }), runner())).toBe(
    committedAt,
  );
});

test('the offline read counts as later when the commit offset puts it before', () => {
  // 08:00 at +05:00 is 03:00 UTC, which the text sorts after 06:00Z.
  const committedAt = '2026-12-21T08:00:00+05:00';

  expect(waitingSince(row({ commit: { committedAt } }), runner())).toBe(
    '2026-12-21T06:00:00Z',
  );
});

test('a commit date that is not a date leaves the offline read', () => {
  expect(
    waitingSince(row({ commit: { committedAt: 'not a date' } }), runner()),
  ).toBe('2026-12-21T06:00:00Z');
});

test('the runner offline longest is the earlier instant, whatever the offsets say', () => {
  // 05:00 at -03:00 is 08:00 UTC: later than 06:00Z, though it sorts first as text.
  const later = runner({
    name: 'later',
    offlineSince: '2026-12-21T05:00:00-03:00',
  });
  const earlier = runner({
    name: 'earlier',
    offlineSince: '2026-12-21T06:00:00Z',
  });

  expect(runnerHolding(row(), [later, earlier])?.name).toBe('earlier');
  expect(runnerHolding(row(), [earlier, later])?.name).toBe('earlier');
});
