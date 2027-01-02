import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { page } from 'vitest/browser';
import { render } from 'vitest-browser-svelte';
import {
  resetDashboardRead,
  settleDashboardRead,
} from '#lib/data/dashboard-read.svelte.js';
import { resetForgeCapabilities } from '#lib/data/forges.js';
import { teachShippedForges } from '#lib/data/forges-fixture.js';
import { forgeNotices } from '#lib/forge-notices.svelte.js';
import Dashboard from '#lib/page/Dashboard.svelte';
import generated from '../../../../../tests/generated/forge-capabilities.json';
import Insights from './+page.svelte';

// A count on Insights and the list its link opens show the same rows with a
// saved From or Needs you pick (#8987). The real Insights page draws the count,
// then the real Dashboard is mounted at the link's address with the same
// saved filters.

const table = generated as { forges: Record<string, object> };
const realFetch = window.fetch;
const address = location.pathname + location.search;
const stamp = new Date().toISOString();

const item = (number: number, over: object = {}) => ({
  forge: 'github',
  repo: 'demo-org/gadget-api',
  number,
  title: `Change ${number}`,
  url: `https://example.test/${number}`,
  author: 'ann',
  authorIsMe: true,
  labels: [],
  createdAt: stamp,
  updatedAt: stamp,
  ci: 'success',
  ...over,
});
const outsider = { author: 'bob', authorIsMe: false };
const ITEMS = [item(1), item(2, outsider), item(3)];

let answer: unknown = {};

beforeEach(() => {
  sessionStorage.clear();
  teachShippedForges();
  vi.stubGlobal(
    'EventSource',
    class {
      addEventListener() {}
      removeEventListener() {}
      close() {}
    },
  );
  window.fetch = ((input: RequestInfo | URL) => {
    const path = new URL(String(input), window.location.origin).pathname;
    if (path === '/api/v1/dashboard')
      return Promise.resolve(Response.json(answer));
    if (path === '/api/v1/status')
      return Promise.resolve(Response.json({ phase: 'ready', version: 'dev' }));
    if (path === '/api/v1/forge-notifications')
      return Promise.resolve(
        Response.json({
          forgejo: 'on',
          notifications: [
            {
              forge: 'github',
              fullName: 'demo-org/gadget-api',
              number: 2,
              kinds: ['mention'],
            },
          ],
        }),
      );
    return Promise.resolve(new Response('{}', { status: 404 }));
  }) as typeof fetch;
});

afterEach(() => {
  window.fetch = realFetch;
  vi.unstubAllGlobals();
  resetDashboardRead();
  resetForgeCapabilities();
  forgeNotices.reset();
  for (const cookie of document.cookie.split(';')) {
    const name = cookie.split('=')[0].trim();
    // biome-ignore lint/suspicious/noDocumentCookie: clearing test state
    if (name) document.cookie = `${name}=; max-age=0; path=/`;
  }
  localStorage.clear();
  sessionStorage.clear();
  history.replaceState(history.state, '', address);
});

const save = (shared: Record<string, string>) => {
  // biome-ignore lint/suspicious/noDocumentCookie: the saved filters
  document.cookie = `forge-board-filters=${encodeURIComponent(
    JSON.stringify({ shared }),
  )}; path=/`;
};

const LISTS = {
  'pull-requests': { view: 'pulls', rows: '#pr-rows > .row' },
  issues: { view: 'issues', rows: '#issue-rows > .row' },
} as const;
type List = keyof typeof LISTS;

// The count Insights shows for a list, and the address its link opens.
async function count(list: List) {
  const issues = list === 'issues';
  history.replaceState(
    history.state,
    '',
    issues ? '#issues' : '#pull-requests',
  );
  settleDashboardRead({
    generatedAt: stamp,
    forges: [],
    pullRequests: issues ? [] : ITEMS,
    issues: issues ? ITEMS : [],
    repos: [],
    firstRefreshDone: true,
  } as never);
  const insights = await render(Insights);
  const link = () =>
    document.querySelector<HTMLAnchorElement>(
      `a.count-link[href^="/${list}.html"]`,
    );
  await expect.poll(link).not.toBeNull();
  const found = {
    name: link()?.getAttribute('aria-label') ?? '',
    href: link()?.getAttribute('href') ?? '',
  };
  await insights.unmount();
  return { shown: Number.parseInt(found.name, 10), href: found.href };
}

// Follows the link and answers how many rows the list draws.
async function follow(list: List, href: string) {
  const issues = list === 'issues';
  answer = {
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
    pullRequests: issues ? [] : ITEMS,
    issues: issues ? ITEMS : [],
    openIssueCount: 0,
    readIntervalSeconds: 30,
  };
  resetDashboardRead();
  history.replaceState(history.state, '', href.slice(href.indexOf('?')));
  await page.viewport(1280, 900);
  await render(Dashboard, { view: LISTS[list].view });
  const rows = () => document.querySelectorAll(LISTS[list].rows).length;
  await expect.poll(rows, { timeout: 5000 }).toBeGreaterThan(0);
  return rows;
}

test.each(['pull-requests', 'issues'] as const)(
  'a %s count link keeps the saved From pick',
  async (list) => {
    save({ from: 'outside' });
    const { shown, href } = await count(list);
    expect(shown).toBe(1);

    const rows = await follow(list, href);
    await expect.poll(rows).toBe(shown);
  },
);

// Insights is never told which rows are marked, so Needs you narrows no count
// there, and the link must not narrow the list either.
test.each(['pull-requests', 'issues'] as const)(
  'a %s count link matches its count with Needs you saved',
  async (list) => {
    // As after a visit to a list: the notifications are already read.
    await forgeNotices.read();
    save({ needs: 'you' });
    const { shown, href } = await count(list);
    expect(shown).toBe(3);

    const rows = await follow(list, href);
    await expect.poll(rows).toBe(shown);
  },
);
