/// <reference types="bun" />
import { expect, test } from 'bun:test';
import { uniqueKeys } from './unique-keys';

test('keys a repeated name apart, and a name keeps its key as others move', () => {
  const [a, b, again] = uniqueKeys(['a', 'b', 'a']);

  expect(again).not.toBe(a);
  expect(uniqueKeys(['b', 'a'])).toEqual([b, a]);
});
