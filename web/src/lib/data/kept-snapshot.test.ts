/// <reference types="bun" />
import { beforeEach, describe, expect, test } from 'bun:test';
import { KEPT_SNAPSHOT_KEY, keptRows } from './kept-snapshot';
import { keptSnapshot } from './kept-snapshot.svelte';

// A page switch is a full page load, so the rows the last page drew are kept in
// the tab and drawn on the first frame of the next one. The first answer from
// the server replaces them.

function memory() {
  const data = new Map<string, string>();
  return {
    getItem: (k: string) => data.get(k) ?? null,
    setItem: (k: string, v: string) => void data.set(k, v),
    removeItem: (k: string) => void data.delete(k),
    data,
  };
}

const answer = {
  generatedAt: '2026-12-09T10:00:00Z',
  firstRefreshDone: true,
  pullRequests: [{ number: 1 }],
  issues: [{ number: 2 }],
  autoMerged: [{ message: 'merged' }],
  queuedActions: [{ id: 'q' }],
};

describe('kept snapshot', () => {
  let storage: ReturnType<typeof memory>;
  beforeEach(() => {
    storage = memory();
    keptSnapshot.reset();
  });

  test('a fresh answer is kept, without what only lives for one answer', () => {
    keptSnapshot.fresh(answer, storage);
    const kept = JSON.parse(
      storage.data.get(KEPT_SNAPSHOT_KEY) ?? 'null',
    ).answer;
    expect(kept.pullRequests).toEqual([{ number: 1 }]);
    expect(kept.autoMerged).toBeUndefined();
    expect(kept.queuedActions).toBeUndefined();
  });

  test('a page with a kept snapshot draws it and says it is from before', () => {
    keptSnapshot.fresh(answer, storage);
    const drawn: unknown[] = [];
    keptSnapshot.show((d) => drawn.push(d), storage);
    expect(drawn).toHaveLength(1);
    expect(keptSnapshot.from).toBe('2026-12-09T10:00:00Z');
  });

  // #6197: kept rows may lack what a link's filter names, so it isn't
  // dropped while they're all there is.
  test('marks the rows as kept while it draws them, and after', () => {
    keptSnapshot.fresh(answer, storage);
    let during = false;
    keptSnapshot.show(() => {
      during = keptRows.painted;
    }, storage);
    expect(during).toBe(true);
    expect(keptRows.painted).toBe(true);
    keptSnapshot.forget(storage);
    expect(keptRows.painted).toBe(false);
  });

  test('a page that has seen nothing draws nothing', () => {
    const drawn: unknown[] = [];
    keptSnapshot.show((d) => drawn.push(d), storage);
    expect(drawn).toEqual([]);
    expect(keptSnapshot.from).toBeNull();
  });

  test('the first fresh answer ends the mark', () => {
    keptSnapshot.fresh(answer, storage);
    keptSnapshot.show(() => {}, storage);
    keptSnapshot.fresh(answer, storage);
    expect(keptSnapshot.from).toBeNull();
  });

  test('an answer that says the first refresh is still running is not kept', () => {
    keptSnapshot.fresh({ ...answer, firstRefreshDone: false }, storage);
    expect(storage.data.size).toBe(0);
  });

  test('a snapshot that cannot be read or has no time is ignored', () => {
    storage.setItem(KEPT_SNAPSHOT_KEY, '{nope');
    const drawn: unknown[] = [];
    keptSnapshot.show((d) => drawn.push(d), storage);
    storage.setItem(
      KEPT_SNAPSHOT_KEY,
      '{"version":1,"answer":{"pullRequests":[]}}',
    );
    keptSnapshot.show((d) => drawn.push(d), storage);
    expect(drawn).toEqual([]);
  });

  test('forgetting drops it, as a session that ended must', () => {
    keptSnapshot.fresh(answer, storage);
    keptSnapshot.forget(storage);
    expect(storage.data.size).toBe(0);
  });

  test('answers that come in a burst are written once, the newest on leaving', () => {
    keptSnapshot.fresh(answer, storage);
    const newer = { ...answer, generatedAt: '2026-12-09T10:00:05Z' };
    keptSnapshot.fresh(newer, storage);
    const kept = () =>
      JSON.parse(storage.data.get(KEPT_SNAPSHOT_KEY) ?? 'null').answer
        .generatedAt;
    expect(kept()).toBe('2026-12-09T10:00:00Z');
    keptSnapshot.flush(storage);
    expect(kept()).toBe('2026-12-09T10:00:05Z');
  });

  test('an answer that lands after the session ended is not kept', () => {
    keptSnapshot.fresh(answer, storage);
    keptSnapshot.forget(storage);
    keptSnapshot.fresh(answer, storage);
    keptSnapshot.flush(storage);
    expect(storage.data.size).toBe(0);
  });

  test('a page that starts again lifts the latch', () => {
    keptSnapshot.forget(storage);
    keptSnapshot.resume();
    keptSnapshot.fresh(answer, storage);
    keptSnapshot.flush(storage);
    expect(storage.data.size).toBe(1);
  });

  test('a snapshot of another shape is ignored', () => {
    const drawn: unknown[] = [];
    for (const kept of [
      { version: 0, answer: { generatedAt: 'x' } },
      { generatedAt: 'x' },
    ]) {
      storage.setItem(KEPT_SNAPSHOT_KEY, JSON.stringify(kept));
      keptSnapshot.show((d) => drawn.push(d), storage);
    }
    expect(drawn).toEqual([]);
  });

  test('a snapshot the page cannot draw is forgotten, and the page carries on', () => {
    keptSnapshot.fresh(answer, storage);
    expect(() =>
      keptSnapshot.show(() => {
        throw new Error('shape');
      }, storage),
    ).not.toThrow();
    expect(storage.data.size).toBe(0);
    expect(keptSnapshot.from).toBeNull();
  });

  test('a full or blocked storage leaves the page working', () => {
    const full = {
      getItem: () => null,
      setItem: () => {
        throw new Error('quota');
      },
      removeItem: () => {},
    };
    expect(() => keptSnapshot.fresh(answer, full)).not.toThrow();
  });
});
