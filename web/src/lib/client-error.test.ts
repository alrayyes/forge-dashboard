import { beforeEach, expect, test } from 'bun:test';
import {
  clientErrorCause,
  lastClientError,
  recordClientError,
  resetClientError,
} from './client-error';

beforeEach(resetClientError);

function thrown(message: string, stack: string): Error {
  const error = new TypeError(message);
  error.stack = stack;
  return error;
}

test('the cause is the name and message plus the first stack frame', () => {
  const cause = clientErrorCause(
    thrown(
      "Cannot read properties of null (reading 'length')",
      [
        "TypeError: Cannot read properties of null (reading 'length')",
        '    at get pending (https://board.example/_app/immutable/nodes/2.AbC1.js:10:21)',
        '    at other (https://board.example/_app/immutable/chunks/x.js:1:1)',
      ].join('\n'),
    ),
  );
  expect(cause.message).toBe(
    "TypeError: Cannot read properties of null (reading 'length')",
  );
  expect(cause.frame).toBe(
    'get pending (/_app/immutable/nodes/2.AbC1.js:10:21)',
  );
});

test('a Firefox or Safari frame is read the same way', () => {
  const cause = clientErrorCause(
    thrown(
      'boom',
      'run@https://board.example/_app/immutable/a.js:3:4\nnext@x:1:1',
    ),
  );
  expect(cause.frame).toBe('run (/_app/immutable/a.js:3:4)');
});

test('the frame keeps no query, fragment or host', () => {
  const cause = clientErrorCause(
    thrown(
      'boom',
      'Error: boom\n    at https://h.example:8443/a/b.js?token=abc#frag:7:8',
    ),
  );
  expect(cause.frame).toBe('/a/b.js:7:8');
});

test('a thrown value that is no Error still says what it was', () => {
  expect(clientErrorCause('plain words').message).toBe('plain words');
  expect(clientErrorCause({ code: 1 }).message).toBe('Non-Error value thrown');
  const bare = new Error('no stack');
  bare.stack = '';
  expect(clientErrorCause(bare).frame).toBeUndefined();
});

test('secrets and long messages are cut before they are copied', () => {
  const key = 'a1b2c3d4'.repeat(6);
  const cause = clientErrorCause(
    new Error(
      `bad token=${key} and Bearer ${key} for me@example.com ${'x '.repeat(300)}`,
    ),
  );
  expect(cause.message).not.toContain(key);
  expect(cause.message).not.toContain('me@example.com');
  expect(cause.message.length).toBeLessThanOrEqual(240);
  expect(cause.message.includes('\n')).toBe(false);
});

test('only the first line of a multi-line message is kept', () => {
  expect(clientErrorCause(new Error('first\nsecond: secret')).message).toBe(
    'Error: first',
  );
});

test('the last recorded error is kept with the status it was shown for', () => {
  expect(lastClientError()).toBeUndefined();
  recordClientError(new Error('one'), 500);
  recordClientError(new Error('two'), 500);
  expect(lastClientError()).toMatchObject({
    status: 500,
    message: 'Error: two',
  });
});
