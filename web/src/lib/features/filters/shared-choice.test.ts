/// <reference types="bun" />
import { describe, expect, test } from 'bun:test';
import { choiceGroup, forgeChoice, sharedChoice } from './shared-choice.js';

// What a filter with nothing picked shows when every result has the same value
// in it: that value, in place of "All" (#8585).

describe('sharedChoice', () => {
  test('is the one choice that holds every result', () => {
    expect(sharedChoice({ a: 2, b: 0 }, 2)).toBe('a');
  });

  test('is nothing while the results differ', () => {
    expect(sharedChoice({ a: 1, b: 1 }, 2)).toBeUndefined();
  });

  test('is nothing when the results share more than one choice', () => {
    expect(sharedChoice({ a: 2, b: 2 }, 2)).toBeUndefined();
  });

  test('is nothing without results', () => {
    expect(sharedChoice({ a: 0 }, 0)).toBeUndefined();
  });
});

describe('forgeChoice', () => {
  const rows = [{ forge: 'a' }, { forge: 'a' }];

  test('shows the one forge every result is on', () => {
    expect(forgeChoice('', rows).shared).toBe('a');
  });

  test('shows none over two forges, no results or a pick', () => {
    expect(forgeChoice('', [...rows, { forge: 'b' }]).shared).toBeUndefined();
    expect(forgeChoice('', []).shared).toBeUndefined();
    expect(forgeChoice('b', rows).shared).toBeUndefined();
  });
});

describe('choiceGroup', () => {
  const counts = { all: 2, a: 2, b: 0 };

  test('shows the shared value as pressed while nothing is picked', () => {
    const group = choiceGroup('all', 'all', counts);
    expect(group.shared).toBe('a');
    expect(group.pressed('a')).toBe(true);
    expect(group.pressed('all')).toBe(false);
  });

  test('saves nothing when the shown value is pressed', () => {
    const saved: string[] = [];
    const group = choiceGroup('all', 'all', counts);
    group.press('a', (value) => saved.push(value));
    expect(saved).toEqual([]);
    group.press('b', (value) => saved.push(value));
    expect(saved).toEqual(['b']);
  });

  test("leaves the user's own pick as it is", () => {
    const group = choiceGroup('b', 'all', counts);
    expect(group.shared).toBeUndefined();
    expect(group.pressed('b')).toBe(true);
    expect(group.pressed('a')).toBe(false);
  });
});
