/// <reference types="bun" />
import { describe, expect, test } from 'bun:test';
import { pickFilterVisible } from './shared-picks';

// A pick filter is drawn while it has an entry to list (#6171), or holds a
// pick the reader may want to clear (#3496). With neither there is nothing to
// open (#8494).
describe('pickFilterVisible', () => {
  test('hides with no choice and nothing picked', () => {
    expect(pickFilterVisible(0, 0)).toBe(false);
  });
  test('shows with one choice', () => {
    expect(pickFilterVisible(1, 0)).toBe(true);
  });
  test('shows with two or more choices', () => {
    expect(pickFilterVisible(2, 0)).toBe(true);
    expect(pickFilterVisible(5, 1)).toBe(true);
  });
  test('shows a pick nothing offers, so it can be cleared', () => {
    expect(pickFilterVisible(0, 1)).toBe(true);
  });
});
