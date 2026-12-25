import { createRawSnippet } from 'svelte';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { page } from 'vitest/browser';
import { render } from 'vitest-browser-svelte';
import Layout from '../routes/(app)/+layout.svelte';
import Branches from '../routes/(app)/+page.svelte';
import { resetDashboardRead } from './dashboard-read.svelte.js';
import { firstRefresh } from './first-refresh.svelte.js';

// The Branches page reads its list once and then only when something says so, so
// a first refresh that finishes in between must make it read again at once. The
// real layout is mounted beside the page, so the flag comes from its own reads of
// /api/v1/dashboard. Moved whole from tests/main-branches-refetch-on-flag.spec.ts
// (#5931).
// https://github.com/alrayyes/forge-dashboard/issues/1729

const realFetch = window.fetch;

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status });

const row = (fullName: string) => ({
  forge: 'github',
  fullName,
  url: `https://example.test/${fullName}`,
  branch: 'main',
  status: 'passed',
  commit: {
    sha: 'd98f3c2',
    subject: `fix: change in ${fullName}`,
    author: 'somebody',
    committedAt: new Date().toISOString(),
  },
  failingJobs: [],
  finishedAt: new Date().toISOString(),
  durationSeconds: 60,
  runUrl: `https://example.test/${fullName}/actions/runs/1`,
  staleSince: null,
});

// What the stand-in server answers next, and what it has been asked.
const server = {
  done: false,
  branches: [] as string[],
  failNext: false as boolean,
  branchReads: 0,
  flagReads: 0,
};

function answer(path: string): Response {
  if (path === '/api/v1/auth/session')
    return json({
      kind: 'local',
      displayName: 'Somebody',
      username: 'somebody',
    });
  if (path === '/api/v1/dashboard') {
    server.flagReads++;
    return json({
      generatedAt: new Date().toISOString(),
      readIntervalSeconds: 1,
      forges: [],
      repos: [],
      pullRequests: [],
      issues: [],
      hiddenDrafts: 0,
      firstRefreshDone: server.done,
    });
  }
  if (path === '/api/v1/main-branches') {
    server.branchReads++;
    if (server.failNext) {
      server.failNext = false;
      return json({ error: 'boom' }, 500);
    }
    return json({
      generatedAt: new Date().toISOString(),
      forges: [],
      branches: server.branches.map(row),
    });
  }
  return json({}, 404);
}

function forget() {
  resetDashboardRead();
  firstRefresh.done = undefined;
  firstRefresh.settled = false;
  firstRefresh.waited = false;
  firstRefresh.startedAt = undefined;
  sessionStorage.clear();
  localStorage.clear();
  for (const cookie of document.cookie.split(';')) {
    const name = cookie.split('=')[0].trim();
    // biome-ignore lint/suspicious/noDocumentCookie: clearing test state
    if (name) document.cookie = `${name}=; max-age=0; path=/`;
  }
}

beforeEach(async () => {
  await page.viewport(1280, 844);
  forget();
  Object.assign(server, {
    done: false,
    branches: [],
    failNext: false,
    branchReads: 0,
    flagReads: 0,
  });
  // A stream that never opens, so only the page's own reads bring rows.
  vi.stubGlobal(
    'EventSource',
    class {
      readyState = 0;
      close() {}
      addEventListener() {}
      removeEventListener() {}
    },
  );
  window.fetch = ((input: RequestInfo | URL) => {
    const url = String(input instanceof Request ? input.url : input);
    return Promise.resolve(
      answer(new URL(url, window.location.origin).pathname),
    );
  }) as typeof fetch;
});

afterEach(() => {
  window.fetch = realFetch;
  vi.unstubAllGlobals();
  forget();
});

// The page first, as a page mounts before the layout around it has any answer.
async function mount() {
  await render(Branches);
  await render(Layout, {
    children: createRawSnippet(() => ({ render: () => '<div></div>' })),
  });
}

const rows = () =>
  document.querySelectorAll('[data-testid="main-branch-row"]').length;
const busy = () => document.querySelector('.list-region[aria-busy="true"]');
const empty = () => document.querySelector('[data-testid="no-repos"]');
const alerts = () =>
  [...document.querySelectorAll<HTMLElement>('[role="alert"]')].filter(
    (el) => !el.hidden && el.textContent?.trim(),
  );

// Both the layout and the page read again when the tab is shown (#6434), so each
// call adds one list read of its own, apart from any the flag causes.
const showTab = () => document.dispatchEvent(new Event('visibilitychange'));

// Long enough for a read that should not happen to have been asked.
const settle = () => new Promise((resolve) => setTimeout(resolve, 300));

// The layout asks again every second here, so allow a few turns of it.
const soon = { timeout: 5000 };

// Loaded, with both answers from before the first refresh ended.
async function mountWhileRefreshing() {
  await mount();
  await expect.poll(() => server.flagReads, soon).toBeGreaterThan(0);
  await expect.poll(() => server.branchReads).toBe(1);
  await expect.poll(busy, soon).not.toBeNull();
}

test('shows the rows as soon as the flag turns true', async () => {
  await mountWhileRefreshing();
  expect(empty()).toBeNull();

  server.branches = ['acme/one', 'acme/two'];
  server.done = true;

  await expect.poll(rows, soon).toBe(2);
  expect(empty()).toBeNull();
  await settle();
  expect(server.branchReads).toBe(2);
});

test('a flag already true on load adds no extra read', async () => {
  server.done = true;
  server.branches = ['acme/one'];
  await mount();
  await expect.poll(rows).toBe(1);
  await expect.poll(() => firstRefresh.done, soon).toBe(true);
  await settle();
  expect(server.branchReads).toBe(1);

  const flags = server.flagReads;
  showTab();
  await expect.poll(() => server.flagReads).toBeGreaterThan(flags);
  await settle();
  // One read for the tab shown again, none for the flag, which stayed true.
  expect(server.branchReads).toBe(2);
});

test('each flip reads once more, a second restart included', async () => {
  await mountWhileRefreshing();
  server.branches = ['acme/one'];
  server.done = true;
  await expect.poll(rows, soon).toBe(1);
  await settle();
  expect(server.branchReads).toBe(2);

  server.done = false;
  showTab();
  await expect.poll(() => firstRefresh.done, soon).toBe(false);
  await expect.poll(() => server.branchReads).toBe(3);
  server.branches = ['acme/one', 'acme/two'];
  server.done = true;

  await expect.poll(rows, soon).toBe(2);
  await settle();
  expect(server.branchReads).toBe(4);
});

test('a failed read on the flip keeps the previous rows', async () => {
  server.done = true;
  server.branches = ['acme/one'];
  await mount();
  await expect.poll(rows).toBe(1);
  await expect.poll(() => firstRefresh.done, soon).toBe(true);

  server.done = false;
  showTab();
  await expect.poll(() => firstRefresh.done, soon).toBe(false);
  // The read for the tab shown again, before the failing one.
  await expect.poll(() => server.branchReads).toBe(2);
  await settle();
  server.failNext = true;
  server.done = true;

  await expect.poll(() => server.branchReads, soon).toBe(3);
  await settle();
  expect(rows()).toBe(1);
  expect(alerts()).toEqual([]);
});
