import { afterEach, describe, expect, test } from 'bun:test';
import { autoMergeOf, lookUpPullRequest } from './pull-lookup.js';
import type { DashboardSnapshot } from './wire.js';

const wanted = { forge: 'github', repo: 'o/r', number: 1 };
const listed = { ...wanted, autoMergeEnabled: true };
const realFetch = globalThis.fetch;
const realWindow = globalThis.window;

function answer(status: number, body: unknown) {
  globalThis.fetch = (async () =>
    new Response(JSON.stringify(body), { status })) as unknown as typeof fetch;
}

afterEach(() => {
  globalThis.fetch = realFetch;
  globalThis.window = realWindow;
});

describe('looking up a pull request the board leaves out', () => {
  test('found, missing and failed', async () => {
    answer(200, { pullRequests: [listed] });
    expect(await lookUpPullRequest(wanted)).toEqual({ found: listed } as never);
    answer(200, { pullRequests: [] });
    expect(await lookUpPullRequest(wanted)).toEqual({ missing: true });
    answer(500, {});
    expect(await lookUpPullRequest(wanted)).toEqual({ failed: true });
  });

  test('a signed-out answer goes to the login page', async () => {
    globalThis.window = {
      location: {
        origin: 'https://board.example',
        pathname: '/',
        search: '',
        href: '',
      },
    } as never;
    answer(401, {});
    expect(await lookUpPullRequest(wanted)).toEqual({ failed: true });
    expect(window.location.href).toBe('/login.html');
  });

  test('auto-merge as a snapshot has it, undefined when not listed', () => {
    const data = { pullRequests: [listed] } as unknown as DashboardSnapshot;
    expect(autoMergeOf(data, 'github:o/r#1')).toBe(true);
    expect(autoMergeOf(data, 'github:o/r#2')).toBeUndefined();
  });
});
