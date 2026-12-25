import { expect, test } from 'bun:test';
import { type PillRow, shownPills } from './pill-model.js';

const row = (items: number[], wanted: number[] = []): PillRow<number> => ({
  items,
  key: 'k',
  lead: 'Closes',
  tone: 'strong',
  matches: (n) => wanted.includes(n),
  pill: () => {
    throw new Error('not drawn here');
  },
});

test('the first three numbers across the groups show', () => {
  expect(shownPills([row([1, 2]), row([3, 4])])).toEqual([[1, 2], [3]]);
});

test('a match behind the "+N" takes a shown place, in its own order', () => {
  expect(shownPills([row([1, 2, 3, 4], [4])])).toEqual([[1, 2, 4]]);
});

test('a match in a later group shows though the first group fills the row', () => {
  expect(shownPills([row([1, 2, 3]), row([4, 5], [5])])).toEqual([[1, 2], [5]]);
});

test('every match shows, though there are more than three', () => {
  expect(shownPills([row([1, 2, 3, 4, 5], [2, 3, 4, 5])])).toEqual([
    [2, 3, 4, 5],
  ]);
});
