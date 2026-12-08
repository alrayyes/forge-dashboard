import { afterEach, describe, expect, test } from 'bun:test';
import type { AutoUpdate } from '#lib/auto-update.js';
import type { PullRequestItem } from '#lib/data/wire.js';
import { imposeChoice, postAutoUpdate } from './requests.js';

const realFetch = globalThis.fetch;
const item = { forge: 'github', repo: 'o/r', number: 3 } as PullRequestItem;

afterEach(() => {
  globalThis.fetch = realFetch;
});

describe('the automatic update choice', () => {
  const au = { enabled: false, source: 'repo' } as AutoUpdate;

  test("a choice is the pull request's own, and none goes back to the repo", () => {
    expect(imposeChoice(au, true)).toEqual({
      ...au,
      enabled: true,
      source: 'pullRequest',
    });
    expect(imposeChoice({ ...au, source: 'pullRequest' }, null)).toEqual(au);
  });

  test('posts the choice, and only a 204 is a success', async () => {
    let sent: unknown;
    let status = 204;
    globalThis.fetch = (async (_url: string, init: RequestInit) => {
      sent = JSON.parse(String(init.body));
      return new Response(null, { status });
    }) as unknown as typeof fetch;
    expect(await postAutoUpdate(item, true)).toBe(true);
    expect(sent).toEqual({
      forge: 'github',
      fullName: 'o/r',
      number: 3,
      enabled: true,
    });
    status = 200;
    expect(await postAutoUpdate(item, null)).toBe(false);
  });
});
