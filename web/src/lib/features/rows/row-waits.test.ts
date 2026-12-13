import { describe, expect, mock, test } from 'bun:test';
import type { PullRequestItem } from '#lib/data/wire.js';
import { STILL_WAITING_MS } from '#lib/wait-chip.js';
import { createRowWaits, type RowWaitsPage } from './row-waits.js';

const unknown = {
  forge: 'github',
  repo: 'o/r',
  number: 1,
  ci: 'success',
  mergeStatus: 'unknown',
  status: null,
  allowedActions: [
    { action: 'merge', blocked: { code: 'status_unknown', message: 'x' } },
  ],
} as unknown as PullRequestItem;

function setup() {
  let now = 1_000;
  const timers = new Map<number, () => void>();
  let next = 0;
  const page: RowWaitsPage = {
    ciModel: () => ({ status: 'success', awaiting: false }),
    isSettled: () => false,
    idScope: () => '',
    mergePhase: () => undefined,
    proactiveActionLockReason: () => null,
    hiddenByRateLimit: () => false,
    redraw: mock(),
    clock: {
      now: () => now,
      set: (run) => {
        timers.set(++next, run);
        return next;
      },
      clear: (id) => {
        timers.delete(id);
      },
    },
  };
  return {
    page,
    timers,
    waits: createRowWaits(page),
    pass: (ms: number) => {
      now += ms;
      for (const [id, run] of [...timers]) {
        timers.delete(id);
        run();
      }
    },
  };
}

describe('a row waiting on an unknown merge status', () => {
  test('runs long after two minutes, and the board is redrawn', () => {
    const { waits, page, pass } = setup();
    expect(waits.mergeWaitOf(unknown)).toBe('status-unknown');
    pass(STILL_WAITING_MS);
    expect(page.redraw).toHaveBeenCalledTimes(1);
    expect(waits.mergeWaitOf(unknown)).toBe('status-unknown-late');
  });

  test('starts afresh once its pull request has left the snapshot', () => {
    const { waits, pass } = setup();
    waits.mergeWaitOf(unknown);
    pass(STILL_WAITING_MS);
    waits.keepOnly(new Set());
    expect(waits.mergeWaitOf(unknown)).toBe('status-unknown');
  });

  test('leaves no timer behind when the page is left', () => {
    const { waits, timers } = setup();
    waits.mergeWaitOf(unknown);
    expect(timers.size).toBe(1);
    waits.destroy();
    expect(timers.size).toBe(0);
    waits.mergeWaitOf({ ...unknown, number: 2 });
    expect(timers.size).toBe(0);
  });
});
