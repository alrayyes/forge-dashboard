import { expect, test } from 'bun:test';
import { sidewaysShift } from './tip-fit';

test('a box inside the screen stays where it is', () => {
  expect(sidewaysShift({ left: 20, right: 280 }, { left: 0, right: 390 })).toBe(
    0,
  );
});

test('a box off the left moves right, to the margin', () => {
  expect(
    sidewaysShift({ left: -50, right: 210 }, { left: 0, right: 390 }),
  ).toBe(58);
});

test('a box off the right moves left, to the margin', () => {
  expect(
    sidewaysShift({ left: 200, right: 460 }, { left: 0, right: 390 }),
  ).toBe(-78);
});

test('a box wider than the screen keeps its start on screen', () => {
  expect(
    sidewaysShift({ left: -10, right: 400 }, { left: 0, right: 320 }),
  ).toBe(18);
});

test('a box clipped by a card inside the screen moves into the card', () => {
  const card = { left: 20, right: 370 };
  expect(sidewaysShift({ left: -50, right: 210 }, card)).toBe(78);
});
