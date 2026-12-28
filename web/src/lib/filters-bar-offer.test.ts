/// <reference types="bun" />
import { describe, expect, test } from 'bun:test';
import { filterBarOffered } from './features/filters';

// Settings' repository list draws its filter bar only when it has more than
// one row to search (#3670). The count is the list before filters, so a filter
// that narrows a longer list keeps the bar.
// https://github.com/alrayyes/forge-dashboard/issues/3670

describe('filterBarOffered', () => {
  test('is off for an empty list, whatever is saved', () => {
    expect(filterBarOffered(0, true)).toBe(false);
    expect(filterBarOffered(0, false)).toBe(false);
  });

  test('is off for a single row with nothing to undo', () => {
    expect(filterBarOffered(1, true)).toBe(false);
  });

  test('is on for two or more rows', () => {
    expect(filterBarOffered(2, true)).toBe(true);
    expect(filterBarOffered(5, false)).toBe(true);
  });

  test('stays on a single row while a filter is active, so it can be cleared', () => {
    expect(filterBarOffered(1, false)).toBe(true);
  });
});
