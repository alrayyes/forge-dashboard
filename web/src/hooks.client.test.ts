import { beforeEach, expect, test, vi } from 'bun:test';
import { handleError } from './hooks.client';
import { lastClientError, resetClientError } from './lib/client-error';

beforeEach(resetClientError);

test('an unexpected error shows the generic text and is kept for the Copy', () => {
  const spy = vi.spyOn(console, 'error').mockImplementation(() => {});
  const error = new RangeError('too deep');
  error.stack =
    'RangeError: too deep\n    at f (https://h.example/_app/a.js:1:2)';
  const shown = handleError({ error, status: 500 } as never);
  spy.mockRestore();
  expect(shown).toEqual({ message: 'Something went wrong on our side' });
  expect(lastClientError()).toEqual({
    status: 500,
    message: 'RangeError: too deep',
    frame: 'f (/_app/a.js:1:2)',
  });
});
