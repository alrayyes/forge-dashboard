/// <reference types="bun" />
import { expect, test } from 'bun:test';
import { BackendStatusError } from '../../dashboard-read-error';
import { isReadOnlyLock } from '../../lock-info';
import {
  isUpdating,
  readDownGaveUp,
  readFailureIsRestart,
  UPDATING_LOCK,
  UPDATING_MAX_FAILED_READS,
  UPDATING_MAX_MS,
  UPDATING_MESSAGE,
} from './updating';

// When the page says "Updating. Back in a moment." (#5739): the dashboard is
// restarting or still on its first refresh, and no forge is to blame.

const idle = { restarting: false, readDown: false, firstRefreshDone: true };

test('is not updating when nothing says so', () => {
  expect(isUpdating(idle)).toBe(false);
  expect(isUpdating({ ...idle, firstRefreshDone: undefined })).toBe(false);
});

test('is updating while the server said it is restarting', () => {
  expect(isUpdating({ ...idle, restarting: true })).toBe(true);
});

test('is updating while the page cannot read the dashboard', () => {
  expect(isUpdating({ ...idle, readDown: true })).toBe(true);
});

test('is updating while the server says its first refresh is running', () => {
  expect(isUpdating({ ...idle, firstRefreshDone: false })).toBe(true);
});

test('a read that got no answer or a gateway error is a restart', () => {
  expect(readFailureIsRestart(new TypeError('Failed to fetch'), false)).toBe(
    true,
  );
  for (const status of [502, 503, 504])
    expect(readFailureIsRestart(new BackendStatusError(status), false)).toBe(
      true,
    );
});

// The read timeout aborts the request, which is not a TypeError.
test('a read the page gave up on is a restart', () => {
  const aborted = new DOMException('aborted', 'AbortError');
  expect(readFailureIsRestart(aborted, true)).toBe(true);
  expect(readFailureIsRestart(aborted, false)).toBe(false);
});

test('a read the backend answered with another error is not a restart', () => {
  for (const status of [400, 401, 403, 404, 500])
    expect(readFailureIsRestart(new BackendStatusError(status), false)).toBe(
      false,
    );
});

test('an answer that is not JSON is a real error, not a restart', () => {
  expect(
    readFailureIsRestart(new SyntaxError('Unexpected token <'), false),
  ).toBe(false);
});

// A restart is over within seconds (the server drains for 5 s and its stop
// grace is 10 s more), so a read that keeps failing is a real outage.
test('keeps saying Updating through a few failed reads', () => {
  expect(readDownGaveUp({ failures: 1, firstFailureAt: 0, now: 1000 })).toBe(
    false,
  );
  expect(
    readDownGaveUp({
      failures: UPDATING_MAX_FAILED_READS - 1,
      firstFailureAt: 0,
      now: 1000,
    }),
  ).toBe(false);
});

test('gives up after enough failed reads in a row', () => {
  expect(
    readDownGaveUp({
      failures: UPDATING_MAX_FAILED_READS,
      firstFailureAt: 0,
      now: 1000,
    }),
  ).toBe(true);
});

test('gives up once it has been failing for the time cap', () => {
  expect(
    readDownGaveUp({
      failures: 1,
      firstFailureAt: 0,
      now: UPDATING_MAX_MS - 1,
    }),
  ).toBe(false);
  expect(
    readDownGaveUp({ failures: 1, firstFailureAt: 0, now: UPDATING_MAX_MS }),
  ).toBe(true);
});

test('the words name no forge', () => {
  expect(UPDATING_MESSAGE).toBe('Updating. Back in a moment.');
});

test('actions are paused: the lock is read-only and says why', () => {
  expect(isReadOnlyLock(UPDATING_LOCK)).toBe(true);
  expect(UPDATING_LOCK.reason).toMatch(/updating/i);
});
