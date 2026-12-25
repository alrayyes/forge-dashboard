import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { page } from 'vitest/browser';
import { render } from 'vitest-browser-svelte';
import generated from '../../../tests/generated/forge-capabilities.json';
import Dashboard from './Dashboard.svelte';
import { resetForgeCapabilities } from './forges';
import { teachShippedForges } from './forges-fixture';

// The force-refresh button: it posts to /api/v1/dashboard/refresh and draws
// the answer, locks itself while the call runs and for the Retry-After the
// server gave, says so when the call fails, and sits in a header with no owner
// switcher. The real Dashboard is mounted over stand-in answers, with the
// app's styles. Moved from tests/dashboard.spec.ts, "force-refresh button"
// (#5931).

const table = generated as { forges: Record<string, object> };

const realFetch = window.fetch;
let unstubbed: string[] = [];
let sharing: string[] = [];
let board: unknown = {};
let refresh: (() => Promise<Response>) | undefined;
let refreshCalls = 0;

const json = (body: unknown, status = 200, headers: HeadersInit = {}) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json', ...headers },
  });

const now = Date.now();
const stamp = new Date(now).toISOString();

const snapshot = (pullRequests: object[]) => ({
  generatedAt: stamp,
  forges: [
    {
      forge: 'github',
      reachable: true,
      repoCount: 1,
      capabilities: { ...table.forges.github },
    },
  ],
  repos: [],
  pullRequests,
  issues: [],
  openIssueCount: 0,
  readIntervalSeconds: 30,
});

const FRESH_PR = {
  forge: 'github',
  repo: 'alrayyes/forge-dashboard',
  number: 1,
  title: 'A fresh PR',
  url: 'https://example.com/1',
  author: 'claude',
  ci: 'success',
  draft: false,
  labels: [],
  createdAt: stamp,
  updatedAt: stamp,
};

beforeEach(() => {
  // The page keeps its last answer in the tab and draws it before the first
  // read, so a test starts with none.
  sessionStorage.clear();
  localStorage.clear();
  teachShippedForges();
  refresh = undefined;
  refreshCalls = 0;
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
    if (path === '/api/v1/dashboard/refresh') {
      refreshCalls++;
      if (refresh) return refresh();
    } else if (path === '/api/v1/dashboard') {
      return Promise.resolve(json(board));
    } else if (path === '/api/v1/status') {
      return Promise.resolve(json({ phase: 'ready', version: 'dev' }));
    } else if (path === '/api/v1/settings/filter-state') {
      return Promise.resolve(json({}));
    } else if (path.startsWith('/api/v1/sharing')) {
      sharing.push(path);
    }
    unstubbed.push(`${init?.method ?? 'GET'} ${path}`);
    return Promise.resolve(json({ error: 'not stubbed' }, 404));
  }) as typeof fetch;
});

afterEach(() => {
  localStorage.clear();
  window.fetch = realFetch;
  vi.unstubAllGlobals();
  sessionStorage.clear();
  resetForgeCapabilities();
  const left = unstubbed;
  unstubbed = [];
  sharing = [];
  expect(left, 'requests with no stubbed answer').toEqual([]);
});

async function mountPulls(pullRequests: object[] = []) {
  board = snapshot(pullRequests);
  await page.viewport(1280, 900);
  await render(Dashboard, { view: 'pulls' });
}

const button = () =>
  document.querySelector('#force-refresh-button') as HTMLButtonElement;
const prRows = () =>
  document.querySelectorAll('#pr-rows > .row') as NodeListOf<HTMLElement>;
// The button stays focusable while it works, so it is aria-disabled, not
// disabled.
const locked = () => button().getAttribute('aria-disabled') === 'true';

test('clicking it calls the endpoint and updates the dashboard from its response', async () => {
  await mountPulls([]);
  // A list with no rows draws no filter bar; the empty state says it.
  await expect
    .element(document.querySelector<HTMLElement>('#pr-empty'))
    .toBeVisible();
  await expect
    .element(document.querySelector<HTMLElement>('.filter-bar'))
    .not.toBeVisible();

  refresh = () => Promise.resolve(json(snapshot([FRESH_PR])));
  await page.elementLocator(button()).click();

  expect(refreshCalls).toBe(1);
  // One unfiltered row draws no filter bar; the row itself is the count.
  await expect.poll(() => prRows().length).toBe(1);
  expect(prRows()[0].textContent).toContain('A fresh PR');
  await expect
    .element(document.querySelector<HTMLElement>('.filter-bar'))
    .not.toBeVisible();
});

test('disables itself immediately, and re-enables after the Retry-After the server gave once the response has landed', async () => {
  await mountPulls([]);
  await expect.poll(locked).toBe(false);

  // Held open briefly so the spinning state has a real window to be seen
  // before it is gone again (#413). The answer is a refresh inside the
  // server's cooldown: the current snapshot and how long to wait (#809).
  refresh = () =>
    new Promise((resolve) =>
      setTimeout(
        () => resolve(json(snapshot([]), 200, { 'Retry-After': '2' })),
        200,
      ),
    );
  await page.elementLocator(button()).click();
  expect(locked()).toBe(true);
  expect(button().classList.contains('is-refreshing')).toBe(true);

  // The spin comes off once the response is in hand, but the button itself
  // stays locked for the Retry-After that follows.
  await expect
    .poll(() => button().classList.contains('is-refreshing'))
    .toBe(false);
  expect(locked()).toBe(true);

  await expect.poll(locked, { timeout: 8000 }).toBe(false);
});

test('a failed refresh shows the existing error banner rather than failing silently', async () => {
  await mountPulls([]);
  refresh = () =>
    Promise.resolve(
      json({ error: 'no background refresh is running yet' }, 404),
    );

  await page.elementLocator(button()).click();

  const banner = () => document.querySelector<HTMLElement>('#error-banner');
  await expect.poll(banner).not.toBeNull();
  await expect.element(banner()).toBeVisible();
  expect(banner()?.textContent).toContain('Could not refresh');
});

test('the dashboard header has no owner switcher and never asks about sharing', async () => {
  await mountPulls([]);

  await expect.element(button()).toBeVisible();
  expect(document.querySelectorAll('#dashboard-owner-select')).toHaveLength(0);
  expect(sharing).toEqual([]);
});
