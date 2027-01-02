import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { page } from 'vitest/browser';
import { render } from 'vitest-browser-svelte';
import generated from '../../../tests/generated/forge-capabilities.json';
import { resetForgeCapabilities } from './data/forges';
import { teachShippedForges } from './data/forges-fixture';
import Dashboard from './page/Dashboard.svelte';

// The dated line of a pull request row and of an issue row: "updated 1h ago"
// with both times in its tip. The real Dashboard is mounted over a stand-in
// answer from /api/v1/dashboard, with the app's styles. Moved from
// tests/dashboard.spec.ts, "time cells say what they are (#1109)" (#5931).

const table = generated as { forges: Record<string, object> };

const realFetch = window.fetch;
let unstubbed: string[] = [];
let answer: unknown = {};

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });

beforeEach(() => {
  // The page keeps its last answer in the tab and draws it before the first
  // read, so a test starts with none.
  sessionStorage.clear();
  teachShippedForges();
  // The live stream never connects: the page draws what the read answered.
  vi.stubGlobal(
    'EventSource',
    class {
      addEventListener() {}
      removeEventListener() {}
      close() {}
    },
  );
  window.fetch = ((input: RequestInfo | URL, init?: RequestInit) => {
    const path = new URL(String(input), window.location.origin).pathname;
    if (path === '/api/v1/dashboard') return Promise.resolve(json(answer));
    if (path === '/api/v1/status')
      return Promise.resolve(json({ phase: 'ready', version: 'dev' }));
    if (path === '/api/v1/settings/filter-state')
      return Promise.resolve(json({}));
    unstubbed.push(`${init?.method ?? 'GET'} ${path}`);
    return Promise.resolve(json({ error: 'not stubbed' }, 404));
  }) as typeof fetch;
});

afterEach(() => {
  window.fetch = realFetch;
  vi.unstubAllGlobals();
  sessionStorage.clear();
  resetForgeCapabilities();
  expect(unstubbed, 'requests with no stubbed answer').toEqual([]);
  unstubbed = [];
});

const now = Date.now();
const item = {
  forge: 'github',
  repo: 'alrayyes/app',
  number: 1,
  title: 'x',
  url: 'https://example.com/1',
  author: 'ryan',
  labels: [],
  createdAt: new Date(now - 5 * 3600_000).toISOString(),
  updatedAt: new Date(now - 3600_000).toISOString(),
};

for (const [name, view, rows] of [
  ['pull request', 'pulls', '#pr-rows'],
  ['issue', 'issues', '#issue-rows'],
] as const) {
  test(`each ${name} row has one dated line: updated, with both times in its tip`, async () => {
    answer = {
      generatedAt: new Date(now).toISOString(),
      forges: [
        {
          forge: 'github',
          reachable: true,
          repoCount: 1,
          capabilities: { ...table.forges.github },
        },
      ],
      repos: [],
      pullRequests: [
        { ...item, draft: false, ci: 'success', mergeStatus: 'mergeable' },
      ],
      issues: [{ ...item, number: 2, milestone: null }],
      openIssueCount: 1,
      readIntervalSeconds: 30,
    };
    await page.viewport(1280, 900);
    await render(Dashboard, { view });
    await expect
      .poll(() => document.querySelectorAll(`${rows} > .row`).length)
      .toBe(1);

    const row = document.querySelector(`${rows} > .row`) as HTMLElement;
    const when = row.querySelector('.activity-when') as HTMLElement;
    // The e2e read text only; the line and its time are also on screen. The
    // tip stays hidden until hovered or focused, so its text is read, not seen.
    await expect.element(when).toBeVisible();
    expect(when.textContent).toContain('updated');
    expect(when.textContent).toContain('1h ago');
    const times = when.querySelectorAll('time');
    expect(times).toHaveLength(1);
    await expect.element(times[0]).toBeVisible();
    const tip = when.querySelector('.when-tip') as HTMLElement;
    expect(tip.textContent).toContain('Opened');
    expect(tip.textContent).toContain('Updated');
  });
}
