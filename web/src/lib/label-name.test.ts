/// <reference types="bun" />
import { expect, test } from 'bun:test';
import { labelParts } from './label-name';

test('a scoped label splits at its last slash', () => {
  expect(labelParts('kind/bug')).toEqual({ scope: 'kind/', value: 'bug' });
  expect(labelParts('a/b/c')).toEqual({ scope: 'a/b/', value: 'c' });
});

test('a name with no scope is all value', () => {
  for (const name of ['bug', '/bug', 'kind/', '']) {
    expect(labelParts(name)).toEqual({ scope: '', value: name });
  }
});
