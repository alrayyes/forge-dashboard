/// <reference types="bun" />
import { expect, test } from 'bun:test';
import {
  READ_RETRY_BUDGET_MS,
  retryRestartRead,
  retryWaitMs,
} from './read-retry';

// An on-demand read behind a dialog that fails the way a restart does retries
// by itself, quietly, inside a budget (#7471).

const ok = () => new Response('{}', { status: 200 });
const status = (s: number, headers: Record<string, string> = {}) =>
  new Response('', { status: s, headers });

// A clock the fake sleep moves, so a test never waits.
function clock() {
  let t = 0;
  const slept: number[] = [];
  return {
    slept,
    env: {
      now: () => t,
      random: () => 0,
      sleep: async (ms: number) => {
        slept.push(ms);
        t += ms;
      },
    },
  };
}

function script(...steps: Array<Response | Error>) {
  let i = 0;
  return async () => {
    const step = steps[Math.min(i++, steps.length - 1)];
    if (step instanceof Error) throw step;
    return step;
  };
}

test('the wait doubles from one second, is capped, and is jittered upward from half', () => {
  expect([0, 1, 2, 3, 4, 5].map((n) => retryWaitMs(n, 1))).toEqual([
    1000, 2000, 4000, 8000, 8000, 8000,
  ]);
  expect([0, 1, 2, 3].map((n) => retryWaitMs(n, 0))).toEqual([
    500, 1000, 2000, 4000,
  ]);
});

test('an answer that is not a restart comes back at once, with no retry', async () => {
  const c = clock();
  for (const s of [200, 400, 401, 404, 429, 500]) {
    const res = await retryRestartRead(script(status(s)), { env: c.env });
    expect(res.status).toBe(s);
  }
  expect(c.slept).toEqual([]);
});

test('502, 503, 504 and a network failure retry until the read works', async () => {
  const c = clock();
  const waiting: number[] = [];
  const res = await retryRestartRead(
    script(status(502), status(503), status(504), new TypeError('x'), ok()),
    { env: c.env, onWaiting: () => waiting.push(1) },
  );
  expect(res.status).toBe(200);
  expect(c.slept).toEqual([500, 1000, 2000, 4000]);
  expect(waiting.length).toBe(4);
});

test('a timeout retries', async () => {
  const c = clock();
  const res = await retryRestartRead(
    script(new DOMException('slow', 'TimeoutError'), ok()),
    { env: c.env },
  );
  expect(res.status).toBe(200);
});

test('Retry-After is a floor on the wait', async () => {
  const c = clock();
  await retryRestartRead(script(status(503, { 'Retry-After': '7' }), ok()), {
    env: c.env,
  });
  expect(c.slept).toEqual([7000]);
});

test('a Retry-After that does not fit the budget ends the retries', async () => {
  const c = clock();
  const res = await retryRestartRead(
    script(status(503, { 'Retry-After': '120' }), ok()),
    { env: c.env },
  );
  expect(res.status).toBe(503);
  expect(c.slept).toEqual([]);
});

test('the last answer comes back once the budget is spent', async () => {
  const c = clock();
  const res = await retryRestartRead(script(status(503)), { env: c.env });
  expect(res.status).toBe(503);
  expect(c.slept.reduce((a, b) => a + b, 0)).toBeLessThanOrEqual(
    READ_RETRY_BUDGET_MS,
  );
  expect(c.slept.length).toBeGreaterThan(3);
});

test('the last failure is thrown once the budget is spent', async () => {
  const c = clock();
  const boom = new TypeError('down');
  await expect(retryRestartRead(script(boom), { env: c.env })).rejects.toBe(
    boom,
  );
});

test('any other thrown error is not retried', async () => {
  const c = clock();
  const err = new DOMException('gone', 'AbortError');
  await expect(retryRestartRead(script(err), { env: c.env })).rejects.toBe(err);
  expect(c.slept).toEqual([]);
});

test('onWaiting is not called when the first read works', async () => {
  const c = clock();
  let called = false;
  await retryRestartRead(script(ok()), {
    env: c.env,
    onWaiting: () => {
      called = true;
    },
  });
  expect(called).toBe(false);
});

test('a stop check ends the retries before the next read', async () => {
  const c = clock();
  let reads = 0;
  let stop = false;
  const read = async () => {
    reads++;
    stop = true;
    return status(503);
  };
  await expect(
    retryRestartRead(read, { env: c.env, shouldStop: () => stop }),
  ).rejects.toMatchObject({ name: 'AbortError' });
  expect(reads).toBe(1);
});

test('a stop check that turns true while asleep ends the retries after the sleep', async () => {
  let reads = 0;
  let stop = false;
  const env = {
    now: () => 0,
    random: () => 0,
    sleep: async () => {
      stop = true;
    },
  };
  await expect(
    retryRestartRead(
      async () => {
        reads++;
        return status(503);
      },
      { env, shouldStop: () => stop },
    ),
  ).rejects.toMatchObject({ name: 'AbortError' });
  expect(reads).toBe(1);
});
