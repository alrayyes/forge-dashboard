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
