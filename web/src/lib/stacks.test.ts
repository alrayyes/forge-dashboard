/// <reference types="bun" />
import { describe, expect, test } from 'bun:test';
import { type Entry, pagesOf } from './stacks';

const single = (item: number): Entry<number> => ({ kind: 'single', item });
const stack = (...items: number[]): Entry<number> => ({
  kind: 'stack',
  members: items.map((item) => ({ item, matched: true })),
});

describe('pagesOf', () => {
  test('starts a new page for a stack that does not fit, and keeps it whole', () => {
    const entries = [single(1), stack(2, 3), single(4)];

    expect(pagesOf(entries, 2)).toEqual([
      [entries[0]],
      [entries[1]],
      [entries[2]],
    ]);
  });

  test('gives a stack bigger than a page a page of its own', () => {
    const entries = [stack(1, 2, 3), single(4)];

    expect(pagesOf(entries, 2)).toEqual([[entries[0]], [entries[1]]]);
  });

  test('has no pages for no entries', () => {
    expect(pagesOf([], 10)).toEqual([]);
  });
});
