/// <reference types="bun" />
import { expect, test } from 'bun:test';
import { pillName, who } from './reactions.js';

const reaction = (count: number, logins: string[]) => ({ count, logins });

test('who says nothing when no one is named', () => {
  expect(who(reaction(0, []))).toBe('');
});

test('who names one, two and three people', () => {
  expect(who(reaction(1, ['alice']))).toBe('from alice');
  expect(who(reaction(2, ['alice', 'bob']))).toBe('from alice and bob');
  expect(who(reaction(3, ['alice', 'bob', 'carol']))).toBe(
    'from alice, bob and carol',
  );
});

test('who adds "and N more" past the named people', () => {
  expect(who(reaction(12, ['alice', 'bob']))).toBe(
    'from alice, bob and 10 more',
  );
});

test('pillName carries the count, the label and the people', () => {
  expect(pillName(reaction(2, ['alice', 'bob']), 'thumbs up')).toBe(
    '2 thumbs up, from alice and bob',
  );
  expect(pillName(reaction(4, []), 'thumbs down')).toBe('4 thumbs down');
});
