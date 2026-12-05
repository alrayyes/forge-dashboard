/// <reference types="bun" />
import { describe, expect, test } from 'bun:test';
import { createBulkRun, runBulk } from './bulk-run.js';

const key = (n: number) => `k${n}`;

describe('createBulkRun', () => {
  test('is idle until a run begins', () => {
    const holder = createBulkRun();
    expect(holder.current()).toBeNull();
    expect(holder.active()).toBe(false);
    // Asking for a row with no run going is a no-op.
    holder.markSent('k1');
  });

  test('a row marked sent during a run is remembered until it ends', async () => {
    const holder = createBulkRun();
    let during: boolean | undefined;
    await runBulk(holder, [1], {
      key,
      send: async () => {
        holder.markSent('k9');
        during = holder.current()?.sent.has('k9');
        return true;
      },
      changed: () => {},
    });
    expect(during).toBe(true);
    expect(holder.current()).toBeNull();
  });
});

describe('runBulk', () => {
  test('sends each row in order, one after another', async () => {
    const holder = createBulkRun();
    const log: string[] = [];
    await runBulk(holder, [1, 2, 3], {
      key,
      send: async (n) => {
        log.push(`start ${n}`);
        await Promise.resolve();
        log.push(`end ${n}`);
        return true;
      },
      changed: () => {},
    });
    expect(log).toEqual([
      'start 1',
      'end 1',
      'start 2',
      'end 2',
      'start 3',
      'end 3',
    ]);
  });

  test('reports progress at the start and after every row, with the run in place', async () => {
    const holder = createBulkRun();
    const seen: Array<[number, number]> = [];
    await runBulk(holder, [1, 2], {
      key,
      send: async () => true,
      changed: () => {
        const run = holder.current();
        seen.push([run?.done ?? -1, run?.total ?? -1]);
      },
    });
    expect(seen).toEqual([
      [0, 2],
      [1, 2],
      [2, 2],
    ]);
    expect(holder.active()).toBe(false);
  });

  test('skips a row already asked for since the run began, and leaves it out of the total', async () => {
    const holder = createBulkRun();
    const sent: number[] = [];
    const result = await runBulk(holder, [1, 2, 3], {
      key,
      send: async (n) => {
        sent.push(n);
        // A row asked for by hand while the run was on row 1.
        if (n === 1) holder.markSent(key(3));
        return true;
      },
      changed: () => {},
    });
    expect(sent).toEqual([1, 2]);
    expect(result?.total).toBe(2);
  });

  test('returns each answer with its row, for the rows it sent', async () => {
    const holder = createBulkRun();
    const result = await runBulk(holder, [1, 2], {
      key,
      send: async (n) => (n === 2 ? 'refused' : null),
      changed: () => {},
    });
    expect(result?.answers).toEqual([
      { item: 1, answer: null },
      { item: 2, answer: 'refused' },
    ]);
  });

  test('a second run while one is going does nothing', async () => {
    const holder = createBulkRun();
    let release: () => void = () => {};
    const first = runBulk(holder, [1], {
      key,
      send: () => new Promise<boolean>((r) => (release = () => r(true))),
      changed: () => {},
    });
    const second = await runBulk(holder, [2], {
      key,
      send: async () => true,
      changed: () => {},
    });
    expect(second).toBeNull();
    release();
    await first;
  });

  test('the run is cleared before the caller continues', async () => {
    const holder = createBulkRun();
    await runBulk(holder, [1], {
      key,
      send: async () => true,
      changed: () => {},
    });
    expect(holder.active()).toBe(false);
  });
});
