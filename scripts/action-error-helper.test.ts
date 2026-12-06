import { expect, test } from 'bun:test';
import { actionError } from '../tests/action-error-helper';

test('a message alone gives the error and the unknown code', () => {
  expect(actionError({ message: 'Nope.' })).toEqual({
    error: 'Nope.',
    message: 'Nope.',
    code: 'unknown',
  });
});

test('an error alone gives the message', () => {
  expect(actionError({ error: 'raw' }).message).toBe('raw');
});

test('what a spec states wins', () => {
  expect(
    actionError({ error: 'raw', message: 'Plain.', code: 'permission' }),
  ).toEqual({ error: 'raw', message: 'Plain.', code: 'permission' });
});
