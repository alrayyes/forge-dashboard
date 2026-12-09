/// <reference types="bun" />
import { describe, expect, test } from 'bun:test';
import type { NavCounts } from './nav-counts.svelte';
import {
  clearNavCountsHint,
  NAV_COUNTS_HINT_KEY,
  readNavCountsHint,
  writeNavCountsHint,
} from './nav-counts-hint';

// Every page is a full page load, so the nav counts would start empty on each
// one. The last known counts are kept in the tab as a hint for the first paint.

const known: NavCounts = {
  branches: { total: 4, failed: 0 },
  pullRequests: { total: 3, failed: 1 },
  issues: { total: 5, failed: 0 },
  releases: { total: 1, failed: 0 },
  bots: { total: 2, failed: 0 },
};

function memory() {
  const data = new Map<string, string>();
  return {
    getItem: (k: string) => data.get(k) ?? null,
    setItem: (k: string, v: string) => void data.set(k, v),
    removeItem: (k: string) => void data.delete(k),
    data,
  };
}

describe('nav counts hint', () => {
  test('what was written is read back', () => {
    const s = memory();
    writeNavCountsHint(known, s);
    expect(readNavCountsHint(s)).toEqual(known);
  });

  test('writing null forgets the hint', () => {
    const s = memory();
    writeNavCountsHint(known, s);
    writeNavCountsHint(null, s);
    expect(s.data.has(NAV_COUNTS_HINT_KEY)).toBe(false);
    expect(readNavCountsHint(s)).toBeNull();
  });

  test('clear forgets the hint', () => {
    const s = memory();
    writeNavCountsHint(known, s);
    clearNavCountsHint(s);
    expect(readNavCountsHint(s)).toBeNull();
  });

  test('nothing stored, garbage and the wrong shape read as no hint', () => {
    const s = memory();
    expect(readNavCountsHint(s)).toBeNull();
    s.setItem(NAV_COUNTS_HINT_KEY, '{not json');
    expect(readNavCountsHint(s)).toBeNull();
    s.setItem(NAV_COUNTS_HINT_KEY, JSON.stringify({ branches: { total: 1 } }));
    expect(readNavCountsHint(s)).toBeNull();
    s.setItem(
      NAV_COUNTS_HINT_KEY,
      JSON.stringify({ ...known, bots: { total: 'x', failed: 0 } }),
    );
    expect(readNavCountsHint(s)).toBeNull();
  });

  test('blocked storage changes nothing and throws nothing', () => {
    const blocked = {
      getItem: () => {
        throw new Error('blocked');
      },
      setItem: () => {
        throw new Error('blocked');
      },
      removeItem: () => {
        throw new Error('blocked');
      },
    };
    expect(readNavCountsHint(blocked)).toBeNull();
    expect(() => writeNavCountsHint(known, blocked)).not.toThrow();
    expect(() => clearNavCountsHint(blocked)).not.toThrow();
  });

  test('no storage at all is no hint', () => {
    expect(readNavCountsHint(undefined)).toBeNull();
    expect(() => writeNavCountsHint(known, undefined)).not.toThrow();
  });
});
