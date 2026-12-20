import { describe, expect, test } from 'bun:test';
import { pageItems } from './page-items.js';

// A gap is drawn as null, so the list reads as the pager does.
const drawn = (page: number, pages: number) =>
  pageItems(page, pages).map((item) => item.page ?? '…');

describe('the page numbers a pager shows', () => {
  test('seven pages or fewer show every number', () => {
    expect(drawn(1, 7)).toEqual([1, 2, 3, 4, 5, 6, 7]);
    expect(drawn(4, 7)).toEqual([1, 2, 3, 4, 5, 6, 7]);
    expect(drawn(1, 1)).toEqual([1]);
  });

  test('more than seven keep the first, last, current and neighbours', () => {
    expect(drawn(10, 20)).toEqual([1, '…', 9, 10, 11, '…', 20]);
  });

  test('either end', () => {
    expect(drawn(1, 8)).toEqual([1, 2, '…', 8]);
    expect(drawn(8, 8)).toEqual([1, '…', 7, 8]);
  });

  test('a gap of one page shows its number', () => {
    expect(drawn(4, 20)).toEqual([1, 2, 3, 4, 5, '…', 20]);
    expect(drawn(17, 20)).toEqual([1, '…', 16, 17, 18, 19, 20]);
  });

  test('a gap of two pages is an ellipsis', () => {
    expect(drawn(5, 20)).toEqual([1, '…', 4, 5, 6, '…', 20]);
  });

  test('every item has a key of its own', () => {
    const keys = pageItems(10, 20).map((item) => item.key);
    expect(new Set(keys).size).toBe(keys.length);
  });
});
