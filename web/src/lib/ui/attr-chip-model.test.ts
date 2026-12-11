/// <reference types="bun" />
import { expect, test } from 'bun:test';
import { labelChips } from './attr-chip-model.js';

test('each label is a label chip, repeats kept', () => {
  expect(labelChips([{ name: 'bug' }, { name: 'bug' }])).toEqual([
    { name: 'label', label: 'bug' },
    { name: 'label', label: 'bug' },
  ]);
});

// The server sends a list it has nothing for as null, not as [].
test('no labels, whether null or left out, is no chips', () => {
  expect(labelChips(null)).toEqual([]);
  expect(labelChips(undefined)).toEqual([]);
});

// The chip is the outlined chip with the forge's label colour as a dot: the
// same rule (labelChipStyle) as the row's chip, so one label looks the same in
// both. The colour never fills the chip or sets its ink.
test('a label with a colour carries the dot colour only', () => {
  expect(labelChips([{ name: 'bug', color: 'D73A4A' }])).toEqual([
    { name: 'label', label: 'bug', style: '--label-dot: #d73a4a' },
  ]);
  expect(labelChips([{ name: 'dark', color: '000000' }])[0]?.style).toBe(
    '--label-dot: #000000',
  );
});

test('a label with no usable colour stays neutral', () => {
  expect(
    labelChips([
      { name: 'a' },
      { name: 'b', color: 'nope' },
      { name: 'c', color: '' },
    ]),
  ).toEqual([
    { name: 'label', label: 'a' },
    { name: 'label', label: 'b' },
    { name: 'label', label: 'c' },
  ]);
});
