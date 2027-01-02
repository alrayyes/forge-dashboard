/// <reference types="bun" />
import { beforeEach, describe, expect, test } from 'bun:test';

// The store is a .svelte.ts module; the preload stands in for its $state rune.
const {
  dashboardRead,
  renewDashboardRead,
  resetDashboardRead,
  retryDashboardRead,
  setDashboardRereader,
  settleDashboardRead,
  settleFailedRead,
} = await import('./dashboard-read.svelte');

// Insights and Webhooks need to tell a read that failed from one that has not
// answered yet, without changing what latches (#1801).
// https://github.com/alrayyes/forge-dashboard/issues/3212

const done = { firstRefreshDone: true, repos: [] };

describe('dashboardRead.lastError', () => {
  beforeEach(() => resetDashboardRead());

  test('starts empty', () => {
    expect(dashboardRead.lastError).toBeNull();
  });

  test('the status behind the error is kept, 0 for no answer (#6937)', () => {
    settleDashboardRead(null, 502, 'The backend answered with an error (502).');
    expect(dashboardRead.lastErrorStatus).toBe(502);
    settleDashboardRead(null, 0, 'Could not reach the backend: offline');
    expect(dashboardRead.lastErrorStatus).toBe(0);
  });

  test('a 5xx records the error and settles nothing', () => {
    settleDashboardRead(null, 500, 'The backend answered with an error (500).');
    expect(dashboardRead.lastError).toBe(
      'The backend answered with an error (500).',
    );
    expect(dashboardRead.state).toBe('pending');
    expect(dashboardRead.latched).toBe(false);
  });

  test('a network error records the error and settles nothing', () => {
    settleDashboardRead(null, 0, 'Could not reach the backend: offline');
    expect(dashboardRead.lastError).toBe(
      'Could not reach the backend: offline',
    );
    expect(dashboardRead.state).toBe('pending');
  });

  test('the next answer clears it', () => {
    settleDashboardRead(null, 502, 'The backend answered with an error (502).');
    settleDashboardRead(done);
    expect(dashboardRead.lastError).toBeNull();
    expect(dashboardRead.state).toBe('answered');
  });

  test('a first-refresh answer that is not done clears it too', () => {
    settleDashboardRead(null, 500, 'The backend answered with an error (500).');
    settleDashboardRead({ firstRefreshDone: false });
    expect(dashboardRead.lastError).toBeNull();
    expect(dashboardRead.latched).toBe(false);
  });

  test('a later failure after an answer is recorded while the data stays', () => {
    settleDashboardRead({ firstRefreshDone: false, repos: [] });
    settleDashboardRead(null, 503, 'The backend answered with an error (503).');
    expect(dashboardRead.lastError).toBe(
      'The backend answered with an error (503).',
    );
    expect(dashboardRead.data).not.toBeNull();
  });

  test('a 404 latches as a failure and is recorded', () => {
    settleDashboardRead(null, 404, 'The backend answered with an error (404).');
    expect(dashboardRead.state).toBe('failed');
    expect(dashboardRead.latched).toBe(true);
    expect(dashboardRead.lastError).toBe(
      'The backend answered with an error (404).',
    );
  });

  test('a 401 latches but records no error, since the page leaves', () => {
    settleDashboardRead(null, 401, 'The backend answered with an error (401).');
    expect(dashboardRead.state).toBe('failed');
    expect(dashboardRead.status).toBe(401);
    expect(dashboardRead.lastError).toBeNull();
  });

  test('once latched, a later failure is ignored', () => {
    settleDashboardRead(done);
    settleDashboardRead(null, 500, 'The backend answered with an error (500).');
    expect(dashboardRead.lastError).toBeNull();
    expect(dashboardRead.state).toBe('answered');
  });

  test('reset clears it', () => {
    settleDashboardRead(null, 500, 'The backend answered with an error (500).');
    resetDashboardRead();
    expect(dashboardRead.lastError).toBeNull();
  });
});

// After the first complete read the data keeps following the layout's answers,
// so Insights' charts and rate limits, the polling-only filter and Settings do
// not stay on the first snapshot (#6201).
// https://github.com/alrayyes/forge-dashboard/issues/6201
describe('dashboardRead after the first complete read', () => {
  beforeEach(() => resetDashboardRead());

  test('a later answer replaces the data', () => {
    settleDashboardRead({ ...done, generatedAt: 'first' } as never);
    settleDashboardRead({ ...done, generatedAt: 'second' } as never);
    expect((dashboardRead.data as { generatedAt?: string }).generatedAt).toBe(
      'second',
    );
    expect(dashboardRead.state).toBe('answered');
  });

  test('a latched failure still ignores later answers until a retry', () => {
    settleDashboardRead(null, 403, 'The backend answered with an error (403).');
    settleDashboardRead(done);
    expect(dashboardRead.state).toBe('failed');
    expect(dashboardRead.data).toBeNull();
  });

  test.each([
    [404, 'The backend answered with an error (404).'],
    [0, 'The backend did not answer.'],
  ])('a later failed read (%i) after an answer is ignored', (status, why) => {
    settleDashboardRead({ ...done, generatedAt: 'kept' } as never);
    settleDashboardRead(null, status, why);
    expect(dashboardRead.state).toBe('answered');
    expect(dashboardRead.lastError).toBeNull();
    expect((dashboardRead.data as { generatedAt?: string }).generatedAt).toBe(
      'kept',
    );
  });
});

describe('retryDashboardRead', () => {
  beforeEach(() => {
    resetDashboardRead();
    setDashboardRereader(null);
  });

  test('runs the layout read', () => {
    let reads = 0;
    setDashboardRereader(() => reads++);
    retryDashboardRead();
    expect(reads).toBe(1);
  });

  test('lifts a latched 4xx so the next answer decides', () => {
    settleDashboardRead(null, 403, 'The backend answered with an error (403).');
    expect(dashboardRead.latched).toBe(true);
    setDashboardRereader(() => settleDashboardRead(done));
    retryDashboardRead();
    expect(dashboardRead.state).toBe('answered');
    expect(dashboardRead.lastError).toBeNull();
    expect(dashboardRead.data).toEqual(done);
  });

  test('keeps the error until the read answers', () => {
    settleDashboardRead(null, 403, 'The backend answered with an error (403).');
    setDashboardRereader(() => {});
    retryDashboardRead();
    expect(dashboardRead.state).toBe('pending');
    expect(dashboardRead.lastError).toBe(
      'The backend answered with an error (403).',
    );
  });
});

// A move to another page used to wipe the read, so Branches and Insights drew
// a loading state while the next answer was awaited. The answer already held
// is what they draw until the next one lands.
describe('renewDashboardRead', () => {
  beforeEach(() => resetDashboardRead());

  test('keeps an answer the page can draw at once', () => {
    settleDashboardRead({ ...done, generatedAt: '2026-12-10T10:00:00Z' });
    renewDashboardRead();
    expect(dashboardRead.state).toBe('answered');
    expect(dashboardRead.data?.generatedAt).toBe('2026-12-10T10:00:00Z');
  });

  test('keeps an answer from before the first refresh ended, still following', () => {
    settleDashboardRead({ firstRefreshDone: false, repos: [] });
    renewDashboardRead();
    expect(dashboardRead.state).toBe('answered');
    expect(dashboardRead.latched).toBe(false);
  });

  test('starts over after a failure, which a retry decides', () => {
    settleDashboardRead(null, 403, 'The backend answered with an error (403).');
    renewDashboardRead();
    expect(dashboardRead.state).toBe('pending');
    expect(dashboardRead.latched).toBe(false);
    expect(dashboardRead.status).toBe(0);
  });

  test('with nothing held, is the cold start', () => {
    renewDashboardRead();
    expect(dashboardRead.state).toBe('pending');
    expect(dashboardRead.data).toBeNull();
  });
});

describe('an older answer', () => {
  beforeEach(() => resetDashboardRead());

  test('does not replace a newer one', () => {
    settleDashboardRead({ ...done, generatedAt: '2026-12-10T10:00:10Z' });
    settleDashboardRead({ ...done, generatedAt: '2026-12-10T10:00:00Z' });
    expect(dashboardRead.data?.generatedAt).toBe('2026-12-10T10:00:10Z');
  });

  test('an equal or newer one does, and one with no readable time does', () => {
    settleDashboardRead({ ...done, generatedAt: '2026-12-10T10:00:10Z' });
    settleDashboardRead({
      ...done,
      generatedAt: '2026-12-10T10:00:10Z',
      repos: [{}],
    });
    expect(dashboardRead.data?.repos).toHaveLength(1);
    settleDashboardRead({
      ...done,
      generatedAt: '2026-12-10T10:00:20Z',
      repos: [],
    });
    expect(dashboardRead.data?.generatedAt).toBe('2026-12-10T10:00:20Z');
    settleDashboardRead({ ...done, repos: [{}, {}] });
    expect(dashboardRead.data?.repos).toHaveLength(2);
  });
});

describe('settleFailedRead (#6937)', () => {
  beforeEach(() => resetDashboardRead());

  test('keeps the request id of an error answer for the error page', () => {
    settleFailedRead(
      new Response('x', { status: 500, headers: { 'X-Request-Id': 'req-5' } }),
    );
    expect(dashboardRead.lastErrorStatus).toBe(500);
    expect(dashboardRead.lastErrorRequestId).toBe('req-5');
  });

  test('keeps none when the answer had none or a malformed one', () => {
    settleFailedRead(new Response('x', { status: 502 }));
    expect(dashboardRead.lastErrorRequestId).toBeUndefined();
    settleFailedRead(
      new Response('x', { status: 502, headers: { 'X-Request-Id': 'a b' } }),
    );
    expect(dashboardRead.lastErrorRequestId).toBeUndefined();
  });
});
