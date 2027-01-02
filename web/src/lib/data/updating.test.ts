/// <reference types="bun" />
import { expect, test } from 'bun:test';
import { BackendStatusError } from '#lib/data/dashboard-read-error.js';
import { isReadOnlyLock } from '#lib/data/lock-info.js';
import {
  afterFailedRead,
  isUpdating,
  NO_FAILED_READS,
  nextReadRun,
  RESTARTING_MESSAGE,
  readDownGaveUp,
  readFailureIsRestart,
  STARTING_MESSAGE,
  UPDATING_LOCK,
  UPDATING_MAX_FAILED_READS,
  UPDATING_MAX_MS,
  UPDATING_MESSAGE,
  updatingMessage,
} from './updating.js';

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

// The run of failed reads is what the cap counts, so a read that works, or one
// the backend answered with a real error, has to end it.
test('a failed read starts a run at one failure, stamped with its time', () => {
  expect(nextReadRun(NO_FAILED_READS, 'restart', 5000)).toEqual({
    failures: 1,
    firstFailureAt: 5000,
  });
});

test('later failed reads add to the run and keep its first time', () => {
  const first = nextReadRun(NO_FAILED_READS, 'restart', 5000);
  expect(nextReadRun(first, 'restart', 9000)).toEqual({
    failures: 2,
    firstFailureAt: 5000,
  });
});

test('a good read ends the run, so the next failure counts from one', () => {
  let run = nextReadRun(NO_FAILED_READS, 'restart', 1000);
  run = nextReadRun(run, 'restart', 2000);
  run = nextReadRun(run, 'success', 3000);
  expect(run).toEqual(NO_FAILED_READS);
  expect(nextReadRun(run, 'restart', 4000)).toEqual({
    failures: 1,
    firstFailureAt: 4000,
  });
});

test('a failure that is not a restart ends the run too', () => {
  let run = nextReadRun(NO_FAILED_READS, 'restart', 1000);
  run = nextReadRun(run, 'restart', 2000);
  run = nextReadRun(run, 'other', 3000);
  expect(run).toEqual(NO_FAILED_READS);
  expect(nextReadRun(run, 'restart', 4000).failures).toBe(1);
});

test('a run still gives up at the failure count or the time cap', () => {
  let run = NO_FAILED_READS;
  for (let i = 0; i < UPDATING_MAX_FAILED_READS; i++)
    run = nextReadRun(run, 'restart', 1000 + i);
  expect(readDownGaveUp({ ...run, now: 1000 + 3 })).toBe(true);
  const slow = nextReadRun(NO_FAILED_READS, 'restart', 1000);
  expect(readDownGaveUp({ ...slow, now: 1000 + UPDATING_MAX_MS })).toBe(true);
  expect(readDownGaveUp({ ...slow, now: 1000 + UPDATING_MAX_MS - 1 })).toBe(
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

test('a failed read that looks like a restart counts toward the run and keeps the page updating', () => {
  const step = afterFailedRead(NO_FAILED_READS, new TypeError('x'), false, 5);
  expect(step).toEqual({
    run: { failures: 1, firstFailureAt: 5 },
    restart: true,
    gaveUp: false,
    readDown: true,
  });
});

test('a restart-looking failure past the cap gives up and is a real outage', () => {
  const run = { failures: UPDATING_MAX_FAILED_READS - 1, firstFailureAt: 0 };
  const step = afterFailedRead(run, new TypeError('x'), false, 10);
  expect(step.gaveUp).toBe(true);
  expect(step.readDown).toBe(false);
  expect(step.restart).toBe(true);
});

test('a real error ends the run and is not a restart', () => {
  const run = { failures: 2, firstFailureAt: 0 };
  const step = afterFailedRead(run, new Error('boom'), false, 10);
  expect(step).toEqual({
    run: NO_FAILED_READS,
    restart: false,
    gaveUp: false,
    readDown: false,
  });
});

test('is updating while the service says it is starting or stopping', () => {
  expect(isUpdating({ ...idle, phase: 'starting' })).toBe(true);
  expect(isUpdating({ ...idle, phase: 'stopping' })).toBe(true);
  expect(isUpdating({ ...idle, phase: 'ready' })).toBe(false);
});

test('says Starting up or Restarting, and Updating for the rest', () => {
  expect(updatingMessage({ ...idle, phase: 'starting' })).toBe(
    STARTING_MESSAGE,
  );
  expect(STARTING_MESSAGE).toBe('Starting up. Back in a moment.');
  expect(updatingMessage({ ...idle, restarting: true })).toBe(
    RESTARTING_MESSAGE,
  );
  expect(updatingMessage({ ...idle, phase: 'stopping' })).toBe(
    RESTARTING_MESSAGE,
  );
  expect(RESTARTING_MESSAGE).toBe('Restarting. Back in a moment.');
  expect(updatingMessage({ ...idle, readDown: true })).toBe(UPDATING_MESSAGE);
});
