/// <reference types="bun" />
import { describe, expect, test } from 'bun:test';
import {
  createFirstRefreshGate,
  twoFrames,
} from '../tests/first-refresh-gate-helper';

// #2195: the gate in front of the main branches list answer. State only, no
// browser, so it does not need a server.

const T = { startMs: 150, servedMs: 600 };

// A clock the test advances itself. A sleep only ends when the driver moves
// time to its due point, so the elapsed time is counted in virtual
// milliseconds and a loaded machine cannot change it.
function fakeClock() {
  let t = 0;
  const timers: { due: number; fire: () => void }[] = [];
  const flush = () => new Promise<void>((r) => setImmediate(r));
  return {
    now: () => t,
    sleep: (ms: number) =>
      new Promise<void>((fire) => timers.push({ due: t + ms, fire })),
    // Runs `fn` to completion, firing timers in order, and returns how many
    // virtual milliseconds it took.
    async took(fn: () => Promise<unknown>) {
      const start = t;
      let settled = false;
      const run = fn().finally(() => (settled = true));
      run.catch(() => {});
      for (;;) {
        await flush();
        if (settled) break;
        if (timers.length === 0) throw new Error('stuck with no timer');
        timers.sort((x, y) => x.due - y.due);
        const next = timers.shift()!;
        t = Math.max(t, next.due);
        next.fire();
      }
      await run;
      return t - start;
    },
  };
}
const setup = () => {
  const clock = fakeClock();
  return { clock, gate: createFirstRefreshGate(T, clock), took: clock.took };
};

describe('first-refresh gate (#2195)', () => {
  test('waits for the dashboard answer of the document', async () => {
    const { clock, gate, took } = setup();
    gate.newDocument();
    gate.trackDashboard(() => clock.sleep(80));
    const ms = await took(() => gate.wait());
    expect(ms).toBe(80);
  });

  test('a second list read in the same document waits again', async () => {
    const { clock, gate, took } = setup();
    gate.newDocument();
    gate.trackDashboard(async () => {});
    await took(() => gate.wait());
    // The poll after the first answer starts another dashboard read.
    gate.trackDashboard(() => clock.sleep(80));
    expect(await took(() => gate.wait())).toBe(80);
  });

  test('a read from the previous document does not satisfy the next', async () => {
    const { clock, gate, took } = setup();
    gate.newDocument();
    gate.trackDashboard(async () => {});
    gate.newDocument();
    gate.trackDashboard(() => clock.sleep(80));
    expect(await took(() => gate.wait())).toBe(80);
  });

  test('a document that reuses a cached read does not pay the full wait', async () => {
    const { clock, gate, took } = setup();
    gate.newDocument();
    // It only pays the start wait, not the served wait.
    const ms = await took(() => gate.wait());
    expect(ms).toBeGreaterThanOrEqual(T.startMs);
    expect(ms).toBeLessThan(T.startMs + 10);
  });

  test('a dashboard handler that throws still counts as answered', async () => {
    const { clock, gate, took } = setup();
    gate.newDocument();
    await gate
      .trackDashboard(async () => {
        throw new Error('fulfill failed');
      })
      .catch(() => {});
    expect(await took(() => gate.wait())).toBeLessThan(T.startMs);
  });

  test('a late handler from the previous document leaves the new counters alone', async () => {
    const { clock, gate, took } = setup();
    gate.newDocument();
    let finish = () => {};
    const late = gate.trackDashboard(
      () => new Promise<void>((r) => (finish = r)),
    );
    gate.newDocument();
    gate.trackDashboard(() => new Promise<void>(() => {}));
    finish();
    await late;
    // The new document's read is still open, so the gate has to wait it out.
    expect(await took(() => gate.wait())).toBeGreaterThanOrEqual(T.servedMs);
  });

  test('a dashboard read that is never answered gives up', async () => {
    const { clock, gate, took } = setup();
    gate.newDocument();
    gate.trackDashboard(() => new Promise<void>(() => {}));
    expect(await took(() => gate.wait())).toBeLessThan(T.servedMs + 10);
  });

  test('the frame wait times out on a page that never paints', async () => {
    const g = globalThis as Record<string, unknown>;
    const had = 'requestAnimationFrame' in g;
    const original = g.requestAnimationFrame;
    const never = {
      // requestAnimationFrame never fires: the callback is dropped.
      evaluate: async <T>(fn: (ms: number) => Promise<T>, ms: number) => {
        g.requestAnimationFrame = () => 0;
        return fn(ms);
      },
    };
    try {
      // Settling at all is the claim: the page's own 200 ms timer ends the wait.
      await twoFrames(never, 200);
    } finally {
      if (had) g.requestAnimationFrame = original;
      else delete g.requestAnimationFrame;
    }
  });

  test('the frame wait test leaves requestAnimationFrame as it found it', () => {
    expect(
      (globalThis as Record<string, unknown>).requestAnimationFrame,
    ).toBeUndefined();
  });
});
