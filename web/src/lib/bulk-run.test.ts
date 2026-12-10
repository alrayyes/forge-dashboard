/// <reference types="bun" />
import { describe, expect, test } from 'bun:test';
import { createBulkRun, forgeWidth, runBulk } from './bulk-run.js';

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
  test('at width one, sends each row in order, one after another', async () => {
    const holder = createBulkRun();
    const log: string[] = [];
    await runBulk(holder, [1, 2, 3], {
      key,
      width: () => 1,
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

const tick = () => new Promise((r) => setTimeout(r, 0));

// A send that stays open until the test lets it end, and the most that were
// open at once.
function gated() {
  const open: Array<() => void> = [];
  let now = 0;
  let most = 0;
  const started: number[] = [];
  return {
    started,
    open,
    most: () => most,
    send: (n: number) => {
      started.push(n);
      now++;
      most = Math.max(most, now);
      return new Promise<boolean>((resolve) =>
        open.push(() => {
          now--;
          resolve(true);
        }),
      );
    },
    // Lets every open send end, and the run take its next step.
    async drain() {
      await tick();
      while (open.length > 0) {
        open.shift()?.();
        await tick();
      }
    },
  };
}

describe('runBulk width', () => {
  test('never has more than the forge width in flight, and the rest wait', async () => {
    const g = gated();
    const run = runBulk(createBulkRun(), [1, 2, 3, 4, 5], {
      key,
      forge: () => 'github',
      width: () => 2,
      send: g.send,
      changed: () => {},
    });
    await tick();
    expect(g.started).toEqual([1, 2]);
    await g.drain();
    await run;
    expect(g.most()).toBe(2);
    expect(g.started).toEqual([1, 2, 3, 4, 5]);
  });

  test('each forge runs at its own width, side by side', async () => {
    const g = gated();
    const run = runBulk(createBulkRun(), [1, 2, 3, 4, 5, 6], {
      key,
      forge: (n) => (n % 2 ? 'github' : 'forgejo'),
      width: (forge) => (forge === 'github' ? 1 : 2),
      send: g.send,
      changed: () => {},
    });
    await tick();
    // github 1 (of 1, 3, 5) and forgejo 2, 4 (of 2, 4, 6).
    expect(g.started.sort()).toEqual([1, 2, 4]);
    await g.drain();
    await run;
    expect(g.most()).toBe(3);
  });

  test('answers come back in the rows order whatever order they finish in', async () => {
    const result = await runBulk(createBulkRun(), [1, 2, 3], {
      key,
      forge: () => 'github',
      width: () => 3,
      send: async (n) => {
        await new Promise((r) => setTimeout(r, (4 - n) * 3));
        return n;
      },
      changed: () => {},
    });
    expect(result?.answers.map((a) => a.answer)).toEqual([1, 2, 3]);
  });

  test('one failure does not stop the others, and is reported with its row', async () => {
    const result = await runBulk(createBulkRun(), [1, 2, 3], {
      key,
      forge: () => 'github',
      width: () => 2,
      send: async (n) => {
        if (n === 2) throw new Error('boom');
        return true;
      },
      changed: () => {},
    });
    expect(result?.answers.map((a) => a.item)).toEqual([1, 3]);
    expect(result?.failures.map((f) => f.item)).toEqual([2]);
  });

  test('a row asked for by hand while the run is on is never sent twice', async () => {
    const holder = createBulkRun();
    const sent: number[] = [];
    await runBulk(holder, [1, 2, 3, 4], {
      key,
      forge: () => 'github',
      width: () => 2,
      send: async (n) => {
        sent.push(n);
        if (n === 1) holder.markSent(key(4));
        await tick();
        return true;
      },
      changed: () => {},
    });
    expect(sent).toEqual([1, 2, 3]);
  });
});

describe('runBulk pace', () => {
  test('a forge that says stop gets no new request, and its unsent rows are held', async () => {
    let limited = false;
    const sent: number[] = [];
    const result = await runBulk(createBulkRun(), [1, 2, 3, 4], {
      key,
      forge: () => 'github',
      width: () => 1,
      pace: () => (limited ? 'stop' : 'go'),
      send: async (n) => {
        sent.push(n);
        // The forge answered rate limited on the second.
        if (n === 2) limited = true;
        return true;
      },
      changed: () => {},
    });
    expect(sent).toEqual([1, 2]);
    expect(result?.held).toEqual([3, 4]);
    expect(result?.total).toBe(2);
  });

  test('stopping one forge leaves the other going', async () => {
    const sent: number[] = [];
    const result = await runBulk(createBulkRun(), [1, 2, 3, 4], {
      key,
      forge: (n) => (n % 2 ? 'github' : 'forgejo'),
      width: () => 1,
      pace: (forge) => (forge === 'github' ? 'stop' : 'go'),
      send: async (n) => {
        sent.push(n);
        return true;
      },
      changed: () => {},
    });
    expect(sent).toEqual([2, 4]);
    expect(result?.held).toEqual([1, 3]);
  });

  test('a rate limited answer stops that forge at once, with no snapshot', async () => {
    const sent: number[] = [];
    const result = await runBulk(createBulkRun(), [1, 2, 3, 4], {
      key,
      forge: () => 'github',
      width: () => 1,
      // The snapshot still says go: only the answer knows.
      pace: () => 'go',
      limited: (answer) => answer === 'limited',
      send: async (n) => {
        sent.push(n);
        return n === 2 ? 'limited' : 'ok';
      },
      changed: () => {},
    });
    expect(sent).toEqual([1, 2]);
    expect(result?.held).toEqual([3, 4]);
    expect(result?.total).toBe(2);
  });

  test('a rate limited answer on one forge leaves the other lane going', async () => {
    const sent: number[] = [];
    const result = await runBulk(createBulkRun(), [1, 2, 3, 4, 5, 6], {
      key,
      forge: (n) => (n % 2 ? 'github' : 'forgejo'),
      width: () => 1,
      limited: (answer) => answer === 'limited',
      send: async (n) => {
        sent.push(n);
        return n === 1 ? 'limited' : 'ok';
      },
      changed: () => {},
    });
    expect(sent.sort()).toEqual([1, 2, 4, 6]);
    expect(result?.held).toEqual([3, 5]);
  });

  test('a rate limited answer starts no request even with width to spare', async () => {
    const sent: number[] = [];
    const result = await runBulk(createBulkRun(), [1, 2, 3, 4], {
      key,
      forge: () => 'github',
      width: () => 2,
      limited: (answer) => answer === 'limited',
      send: async (n) => {
        sent.push(n);
        return n === 1 ? 'limited' : 'ok';
      },
      changed: () => {},
    });
    // 1 and 2 went out together; 3 and 4 never start.
    expect(sent).toEqual([1, 2]);
    expect(result?.held).toEqual([3, 4]);
  });

  test('a low budget keeps the run to one request at a time', async () => {
    const g = gated();
    const run = runBulk(createBulkRun(), [1, 2, 3], {
      key,
      forge: () => 'github',
      width: () => 3,
      pace: () => 'one',
      send: g.send,
      changed: () => {},
    });
    await g.drain();
    await run;
    expect(g.most()).toBe(1);
  });

  test('progress counts held rows, so the run ends at its total', async () => {
    const holder = createBulkRun();
    let last: [number, number] = [0, 0];
    await runBulk(holder, [1, 2], {
      key,
      forge: () => 'github',
      width: () => 1,
      pace: () => 'stop',
      send: async () => true,
      changed: () => {
        const r = holder.current();
        last = [r?.done ?? -1, r?.total ?? -1];
      },
    });
    expect(last).toEqual([2, 2]);
  });
});

describe('forgeWidth', () => {
  test('is a small fixed number, and never wider than a handful', () => {
    expect(forgeWidth('any')).toBeGreaterThan(1);
    expect(forgeWidth('any')).toBeLessThanOrEqual(4);
  });
});
