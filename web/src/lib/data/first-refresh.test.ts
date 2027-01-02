/// <reference types="bun" />
import { describe, expect, test } from 'bun:test';
import {
  branchesAwaitingFlag,
  branchesLoading,
  FIRST_REFRESH_SHOW_DELAY_MS,
  FIRST_REFRESH_SLOW_MS,
  firstRefreshCallsForRead,
  firstRefreshLoading,
  firstRefreshPending,
  firstRefreshStatus,
  hasTimestamp,
  readPhase,
} from './first-refresh';

// The page does not decide whether it has loaded; the server says so with
// `firstRefreshDone`. This is only the rule for what to draw from that answer.
// https://github.com/alrayyes/forge-dashboard/issues/1672

describe('firstRefreshPending', () => {
  test('is pending only while the server says the first refresh is not done', () => {
    expect(firstRefreshPending(false)).toBe(true);
  });

  test('is not pending once the server says it is done', () => {
    expect(firstRefreshPending(true)).toBe(false);
  });

  test('a missing flag counts as loaded, so an older server changes nothing', () => {
    expect(firstRefreshPending(undefined)).toBe(false);
    expect(firstRefreshPending(null)).toBe(false);
  });
});

describe('firstRefreshStatus', () => {
  test('says nothing when not pending', () => {
    expect(firstRefreshStatus(false, 0, 'issues')).toBe('');
    expect(firstRefreshStatus(false, FIRST_REFRESH_SLOW_MS * 3, 'issues')).toBe(
      '',
    );
  });

  test.each([
    ['issues', 'Loading your issues…'],
    ['pull requests', 'Loading your pull requests…'],
    ['bot pull requests', 'Loading your bot pull requests…'],
    ['release pull requests', 'Loading your release pull requests…'],
    ['branches', 'Loading your branches…'],
    ['insights', 'Loading your insights…'],
  ] as const)('names %s while it is loading', (subject, line) => {
    expect(firstRefreshStatus(true, 0, subject)).toBe(line);
    expect(firstRefreshStatus(true, FIRST_REFRESH_SLOW_MS - 1, subject)).toBe(
      line,
    );
  });

  test('the slow line starts at ten seconds', () => {
    expect(FIRST_REFRESH_SLOW_MS).toBe(10_000);
  });

  test('says it can take a while after about ten seconds, on every subject', () => {
    for (const subject of ['issues', 'pull requests', 'branches'] as const) {
      expect(firstRefreshStatus(true, FIRST_REFRESH_SLOW_MS, subject)).toBe(
        'Still loading. The first refresh can take a while after a restart.',
      );
    }
  });
});

describe('branchesAwaitingFlag', () => {
  test('waits while the flag request is open and the list is empty', () => {
    expect(branchesAwaitingFlag(false, 0)).toBe(true);
  });

  test('never waits once the request has settled, even when it failed', () => {
    expect(branchesAwaitingFlag(true, 0)).toBe(false);
  });

  test('never hides rows that are already there', () => {
    expect(branchesAwaitingFlag(false, 3)).toBe(false);
  });
});

describe('branchesLoading', () => {
  const unanswered = { done: undefined, settled: false, waited: true };

  test('draws the skeleton on a cold start with no rows held', () => {
    expect(branchesLoading(unanswered, 0)).toBe(true);
  });

  test('keeps drawn rows while the dashboard answer is late', () => {
    expect(branchesLoading(unanswered, 3)).toBe(false);
  });

  test('believes a server that says the first refresh is not done', () => {
    expect(
      branchesLoading({ done: false, settled: true, waited: true }, 3),
    ).toBe(true);
  });

  test('waits for the show delay', () => {
    expect(branchesLoading({ ...unanswered, waited: false }, 0)).toBe(false);
  });
});

describe('firstRefreshLoading', () => {
  const unanswered = { done: undefined, settled: false, waited: false };

  test('draws nothing before the show delay, so a warm load never flashes', () => {
    expect(firstRefreshLoading(unanswered)).toBe(false);
  });

  test('is loading once the delay has run out with no answer yet', () => {
    expect(firstRefreshLoading({ ...unanswered, waited: true })).toBe(true);
  });

  test('the delay is a fifth of a second', () => {
    expect(FIRST_REFRESH_SHOW_DELAY_MS).toBe(200);
  });

  test('an answer of false is loading at once, without waiting', () => {
    expect(
      firstRefreshLoading({ done: false, settled: true, waited: false }),
    ).toBe(true);
  });

  test('an answer of true is loaded, even after the delay ran out', () => {
    expect(
      firstRefreshLoading({ done: true, settled: true, waited: true }),
    ).toBe(false);
  });

  test('a missing flag counts as loaded', () => {
    expect(
      firstRefreshLoading({ done: undefined, settled: true, waited: true }),
    ).toBe(false);
  });

  test('a failed first request settles to the tolerant state', () => {
    expect(
      firstRefreshLoading({ done: undefined, settled: true, waited: true }),
    ).toBe(false);
  });
});

describe('hasTimestamp', () => {
  test('Go zero time is not a timestamp', () => {
    expect(hasTimestamp('0001-01-01T00:00:00Z')).toBe(false);
  });

  test('absent or unparsable is not a timestamp', () => {
    expect(hasTimestamp(undefined)).toBe(false);
    expect(hasTimestamp(null)).toBe(false);
    expect(hasTimestamp('')).toBe(false);
    expect(hasTimestamp('nope')).toBe(false);
  });

  test('a real time is', () => {
    expect(hasTimestamp('2026-10-17T10:00:00Z')).toBe(true);
  });
});

describe('firstRefreshCallsForRead', () => {
  test('is true when the flag turns from false to true', () => {
    expect(firstRefreshCallsForRead(false, true, false)).toBe(true);
  });

  test('is false when the flag was never seen as false', () => {
    expect(firstRefreshCallsForRead(undefined, true, false)).toBe(false);
    expect(firstRefreshCallsForRead(true, true, false)).toBe(false);
  });

  test('is false while the flag stays false or goes back to false', () => {
    expect(firstRefreshCallsForRead(false, false, false)).toBe(false);
    expect(firstRefreshCallsForRead(true, false, false)).toBe(false);
    expect(firstRefreshCallsForRead(false, undefined, false)).toBe(false);
  });

  // The list was answered empty before the page knew the flag (#8619).
  test('is true once done for an empty list asked for before that', () => {
    expect(firstRefreshCallsForRead(undefined, true, true)).toBe(true);
    expect(firstRefreshCallsForRead(true, true, true)).toBe(true);
  });

  test('waits for done even with such an empty list', () => {
    expect(firstRefreshCallsForRead(undefined, false, true)).toBe(false);
    expect(firstRefreshCallsForRead(undefined, undefined, true)).toBe(false);
  });
});

describe('readPhase', () => {
  const read = (
    state: 'pending' | 'answered' | 'failed',
    lastError: string | null = null,
  ) => ({ state, lastError });

  test('is pending before any answer', () => {
    expect(readPhase(read('pending'), undefined)).toBe('pending');
  });

  test('is pending for an answer that says the first refresh is running', () => {
    expect(readPhase(read('answered'), false)).toBe('pending');
  });

  test('is resolved for an answer that is done or carries no flag', () => {
    expect(readPhase(read('answered'), true)).toBe('resolved');
    expect(readPhase(read('answered'), undefined)).toBe('resolved');
  });

  test('is failed for a latched failure or a read that errored', () => {
    expect(readPhase(read('failed'), undefined)).toBe('failed');
    expect(readPhase(read('pending', 'boom'), undefined)).toBe('failed');
    expect(readPhase(read('answered', 'boom'), false)).toBe('failed');
  });
});
