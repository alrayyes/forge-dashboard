import { expect, test } from 'bun:test';
import { failedRead } from './dashboard-read-error';
import { cleanRequestId, requestIdOf } from './request-id';

const headers = (id?: string) =>
  new Headers(id === undefined ? {} : { 'X-Request-Id': id });

test('a well-formed id is read from the header', () => {
  expect(requestIdOf(headers('Ab-9_z'))).toBe('Ab-9_z');
  expect(requestIdOf(headers('a'.repeat(64)))).toBe('a'.repeat(64));
});

test('no header, or a malformed one, gives nothing', () => {
  expect(requestIdOf(headers())).toBeUndefined();
  expect(requestIdOf(headers('a'.repeat(65)))).toBeUndefined();
  expect(requestIdOf(headers('a b'))).toBeUndefined();
  expect(requestIdOf(headers('a/b?x=1'))).toBeUndefined();
  expect(requestIdOf(headers('<b>'))).toBeUndefined();
  expect(cleanRequestId('')).toBeUndefined();
  expect(cleanRequestId(null)).toBeUndefined();
});

test('a failed read carries the status, the words and the id', () => {
  const res = new Response('x', {
    status: 503,
    headers: { 'X-Request-Id': 'req-42' },
  });
  expect(failedRead(res)).toEqual({
    status: 503,
    message: 'The backend answered with an error (503).',
    requestId: 'req-42',
  });
  expect(failedRead(new Response('x', { status: 500 })).requestId).toBe(
    undefined,
  );
});
