import { afterEach, describe, expect, jest, test } from 'bun:test';
import type { ActionState } from '../../data/wire';
import { createRateLimitReset } from './rate-limit-reset';

const NOW = Date.parse('2026-10-22T12:00:00Z');

const forge = (minutes: number, remaining = 0) => ({
  forge: 'github',
  reachable: true,
  rateLimits: [
    {
      name: 'rest' as const,
      limit: 5000,
      remaining,
      resetsAt: new Date(NOW + minutes * 60_000).toISOString(),
    },
  ],
});

function setup(
  forges: ReturnType<typeof forge>[],
  read: () => Promise<unknown> = async () => {},
) {
  jest.useFakeTimers({ now: NOW });
  const state: Record<string, ActionState> = {
    limited: { phase: 'locked', code: 'rate_limited' },
    denied: { phase: 'locked', code: 'forbidden' },
  };
  const calls = { drawn: [] as unknown[][], reads: 0, said: 0 };
  const reset = createRateLimitReset({
    forges: () => forges,
    lockStates: () => [state],
    redraw: (alerts) => {
      calls.drawn.push(alerts);
    },
    read: () => {
      calls.reads++;
      return read();
    },
    done: () => {
      calls.said++;
    },
  });
  return { reset, state, calls };
}

// Lets the read's promise settle.
const settle = async () => {
  await Promise.resolve();
  await Promise.resolve();
};

afterEach(() => {
  jest.useRealTimers();
});

describe('createRateLimitReset', () => {
  test('at the soonest reset it drops the rate limit locks, redraws, reads and says so', async () => {
    const { reset, state, calls } = setup([forge(30), forge(10)]);
    reset.schedule();
    jest.advanceTimersByTime(10 * 60_000);
    expect(calls.reads).toBe(0);
    jest.advanceTimersByTime(250);
    await settle();
    expect(Object.keys(state)).toEqual(['denied']);
    expect(calls.drawn).toHaveLength(1);
    expect(calls.reads).toBe(1);
    expect(calls.said).toBe(1);
    // The later reset is waited for in turn.
    jest.advanceTimersByTime(20 * 60_000);
    await settle();
    expect(calls.reads).toBe(2);
  });

  test('a failed read says nothing', async () => {
    const { reset, calls } = setup([forge(10)], () =>
      Promise.reject(new Error('down')),
    );
    reset.schedule();
    jest.advanceTimersByTime(11 * 60_000);
    await settle();
    expect(calls.reads).toBe(1);
    expect(calls.said).toBe(0);
  });

  test('nothing spent waits for nothing, and stop cancels the wait', () => {
    const idle = setup([forge(10, 4000)]);
    idle.reset.schedule();
    jest.advanceTimersByTime(11 * 60_000);
    expect(idle.calls.reads).toBe(0);

    const stopped = setup([forge(10)]);
    stopped.reset.schedule();
    stopped.reset.stop();
    jest.advanceTimersByTime(11 * 60_000);
    expect(stopped.calls.reads).toBe(0);
  });

  test("a low budget's reset only redraws (#6344)", async () => {
    const { reset, state, calls } = setup([forge(10, 100)]);
    reset.schedule();
    jest.advanceTimersByTime(11 * 60_000);
    await settle();
    expect(calls.drawn).toEqual([[]]);
    expect(Object.keys(state)).toEqual(['limited', 'denied']);
    expect(calls.reads).toBe(0);
    expect(calls.said).toBe(0);
  });

  test('a spent reset just after a low one is still read', async () => {
    const { reset, calls } = setup([forge(10, 100), forge(10.001)]);
    reset.schedule();
    jest.advanceTimersByTime(11 * 60_000);
    await settle();
    expect(calls.reads).toBe(1);
    expect(calls.said).toBe(1);
  });

  test('a reset already past is not waited for', async () => {
    const { reset, calls } = setup([forge(-1), forge(10)]);
    reset.schedule();
    jest.advanceTimersByTime(1000);
    await settle();
    expect(calls.reads).toBe(0);
    jest.advanceTimersByTime(10 * 60_000);
    await settle();
    expect(calls.reads).toBe(1);
  });
});
