import { expect, test } from 'bun:test';
import { anyRowHoldsTheBoard } from '#lib/data/row-action-in-flight.js';
import { type HoldingStates, holdingStates } from './hold-states.js';

// The action state maps whose rows hold the board while one is mid-way (#212).

type Map = Record<string, { phase: string }>;

function maps(): { [K in keyof HoldingStates]: Map } {
  return {
    merge: {},
    close: {},
    updateBranch: {},
    dependabot: {},
    renovateRebase: {},
    cancelRenovateRebase: {},
    autoMerge: {},
    cancelAutoMerge: {},
  };
}

test('nothing holds the board while every map is empty', () => {
  expect(anyRowHoldsTheBoard(holdingStates(maps()))).toBe(false);
});

test.each(Object.keys(maps()) as (keyof HoldingStates)[])(
  'a row mid-way in the %s map holds the board',
  (name) => {
    const all = maps();
    all[name].one = { phase: 'working' };
    expect(anyRowHoldsTheBoard(holdingStates(all))).toBe(true);
  },
);

test('a row at rest in every map holds nothing', () => {
  const all = maps();
  for (const map of Object.values(all)) map.one = { phase: 'idle' };
  expect(anyRowHoldsTheBoard(holdingStates(all))).toBe(false);
});

test('the maps are read when asked, not copied', () => {
  const all = maps();
  const list = holdingStates(all);
  all.merge.late = { phase: 'merging' };
  expect(list).toContain(all.merge);
});
