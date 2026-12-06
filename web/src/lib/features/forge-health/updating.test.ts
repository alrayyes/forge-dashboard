/// <reference types="bun" />
import { expect, test } from 'bun:test';
import { BackendStatusError } from '../../dashboard-read-error';
import { isReadOnlyLock } from '../../lock-info';
import {
  isUpdating,
  readFailureIsRestart,
  UPDATING_LOCK,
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
  expect(readFailureIsRestart(new Error('aborted'), true)).toBe(true);
  for (const status of [502, 503, 504])
    expect(readFailureIsRestart(new BackendStatusError(status), false)).toBe(
      true,
    );
});

test('a read the backend answered with another error is not a restart', () => {
  for (const status of [400, 401, 403, 404, 500])
    expect(readFailureIsRestart(new BackendStatusError(status), false)).toBe(
      false,
    );
});

test('the words name no forge', () => {
  expect(UPDATING_MESSAGE).toBe('Updating. Back in a moment.');
});

test('actions are paused: the lock is read-only and says why', () => {
  expect(isReadOnlyLock(UPDATING_LOCK)).toBe(true);
  expect(UPDATING_LOCK.reason).toMatch(/updating/i);
});
