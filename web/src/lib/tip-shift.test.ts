import { expect, test } from 'bun:test';
import { tipShift } from './tip-shift.js';

const box = { left: 8, right: 1000 };

test('a tip inside the box stays where it is', () => {
  expect(tipShift({ left: 800, right: 1000 }, box)).toBe(0);
});

test('a tip past the right edge is moved back by what spills', () => {
  expect(tipShift({ left: 850, right: 1029 }, box)).toBe(-29);
});

test('a tip wider than the box stops at the left edge', () => {
  expect(tipShift({ left: 20, right: 1100 }, box)).toBe(-12);
});

test('a tip that already starts left of the box is not pushed right', () => {
  expect(tipShift({ left: 0, right: 1100 }, box)).toBe(0);
});
