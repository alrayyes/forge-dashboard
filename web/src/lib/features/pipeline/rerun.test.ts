import { afterEach, expect, test } from 'bun:test';
import type { PullRequestItem } from '#lib/data/wire.js';
import { postRerunChecks } from './rerun.js';

const realFetch = globalThis.fetch;
const item = { forge: 'github', repo: 'o/r', number: 3 } as PullRequestItem;

afterEach(() => {
  globalThis.fetch = realFetch;
});

test('asks for the rerun, and a refusal throws', async () => {
  const sent: unknown[] = [];
  let status = 204;
  globalThis.fetch = (async (url: string, init: RequestInit) => {
    sent.push([url, JSON.parse(String(init.body))]);
    return new Response(status === 204 ? null : '{}', { status });
  }) as unknown as typeof fetch;
  await postRerunChecks(item);
  expect(sent).toEqual([
    [
      '/api/v1/pull-requests/rerun-checks',
      { forge: 'github', fullName: 'o/r', number: 3 },
    ],
  ]);
  status = 502;
  await expect(postRerunChecks(item)).rejects.toBeDefined();
});
