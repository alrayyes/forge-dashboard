import { beforeEach, expect, test } from 'bun:test';
import {
  lastFailedRequestId,
  resetFailedRequestId,
  traceFailedResponses,
} from './failed-response';

beforeEach(resetFailedRequestId);

function target(respond: () => Promise<Response>) {
  const t = {
    fetch: ((_input: unknown) => respond()) as unknown as typeof fetch,
  };
  traceFailedResponses(t);
  return t;
}

function answer(
  status: number,
  id: string | null,
  url = 'https://h.example/api/v1/x',
) {
  const res = new Response('{}', {
    status,
    headers: id ? { 'X-Request-Id': id } : {},
  });
  Object.defineProperty(res, 'url', { value: url });
  return res;
}

test('the id of a 5xx answer from the API is kept', async () => {
  const t = target(async () => answer(500, 'req-5'));
  await t.fetch('/api/v1/x');
  expect(lastFailedRequestId()).toBe('req-5');
});

test('a success, a 4xx and a page outside the API keep nothing', async () => {
  for (const res of [
    answer(200, 'a'),
    answer(404, 'b'),
    answer(500, 'c', 'https://h.example/other'),
  ]) {
    const t = target(async () => res);
    await t.fetch('/x');
  }
  expect(lastFailedRequestId()).toBeUndefined();
});

test('the report call is not traced, or an error report could replace the id', async () => {
  const t = target(async () =>
    answer(500, 'rep', 'https://h.example/api/v1/client-errors'),
  );
  await t.fetch('/api/v1/client-errors');
  expect(lastFailedRequestId()).toBeUndefined();
});

test('an id of the wrong shape is dropped', async () => {
  const t = target(async () => answer(502, 'bad id!'));
  await t.fetch('/api/v1/x');
  expect(lastFailedRequestId()).toBeUndefined();
});

test('the answer reaches the caller unchanged, and a failure passes through', async () => {
  const res = answer(500, 'req-1');
  const t = target(async () => res);
  expect(await t.fetch('/api/v1/x')).toBe(res);
  const down = target(() => Promise.reject(new TypeError('Failed to fetch')));
  await expect(down.fetch('/api/v1/x')).rejects.toThrow('Failed to fetch');
});
