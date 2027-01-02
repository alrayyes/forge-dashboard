import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { page } from 'vitest/browser';
import { render } from 'vitest-browser-svelte';
import generated from '../../../../tests/generated/forge-capabilities.json';
import { resetForgeCapabilities } from '../data/forges';
import { teachShippedForges } from '../data/forges-fixture';
import Dashboard from './Dashboard.svelte';

// Pagination of the pull request list: no controls under one page, page
// buttons and a size select over it, and a filter that shrinks the set below
// one page. The real Dashboard is mounted over a stand-in answer from
// /api/v1/dashboard, with the app's styles. Moved from tests/dashboard.spec.ts,
// "pagination" (#5931).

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
  localStorage.clear();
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
  localStorage.clear();
  window.fetch = realFetch;
  vi.unstubAllGlobals();
  sessionStorage.clear();
  resetForgeCapabilities();
  expect(unstubbed, 'requests with no stubbed answer').toEqual([]);
  unstubbed = [];
});

const now = Date.now();
const makePR = (n: number, title = `PR number ${n}`) => ({
  forge: 'github',
  repo: 'alrayyes/forge-dashboard',
  number: n,
  title,
  url: `https://example.com/${n}`,
  author: 'claude',
  ci: 'success',
  draft: false,
  mergeStatus: 'mergeable',
  labels: [],
  createdAt: new Date(now).toISOString(),
  updatedAt: new Date(now).toISOString(),
});

async function mountWith(prs: ReturnType<typeof makePR>[]) {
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
    pullRequests: prs,
    issues: [],
    openIssueCount: 0,
    readIntervalSeconds: 30,
  };
  await page.viewport(1280, 900);
  await render(Dashboard, { view: 'pulls' });
}

const rows = () => document.querySelectorAll('#pr-rows > .row').length;
const pager = () => document.querySelector('#pr-pagination') as HTMLElement;
const pages = () =>
  document.querySelectorAll('#pr-pagination-pages .pagination-page');
const active = () =>
  document.querySelector(
    '#pr-pagination-pages .pagination-page.active',
  ) as HTMLElement;

const thirty = () => Array.from({ length: 30 }, (_, i) => makePR(i + 1));

test('a filtered set under one page shows no pagination controls', async () => {
  await mountWith([makePR(1), makePR(2)]);
  await expect.poll(rows).toBe(2);
  await expect.element(pager()).not.toBeVisible();
});

test('a set over one page paginates, and changing the page size re-pages from page 1', async () => {
  await mountWith(thirty());

  // Default page size is 25, so 30 PRs means page 1 of 2.
  await expect.poll(rows).toBe(25);
  await expect.element(pager()).toBeVisible();
  expect(active().textContent?.trim()).toBe('1');

  const two = [...pages()].find((b) => b.textContent?.trim() === '2');
  await page.elementLocator(two as HTMLElement).click();
  await expect.poll(rows).toBe(5);
  expect(active().textContent?.trim()).toBe('2');

  // Changing page size while on page 2 resets to page 1 of the new size
  // rather than showing a confusing partial page.
  await page
    .elementLocator(document.querySelector('#pr-page-size') as HTMLElement)
    .selectOptions('50');
  await expect.poll(rows).toBe(30);
  // The person chose this size, so the select stays; only the page buttons
  // go (#3400).
  await expect.element(pager()).toBeVisible();
  expect(
    (document.querySelector('#pr-page-size') as HTMLSelectElement).value,
  ).toBe('50');
  expect(pages()).toHaveLength(0);
});

test('a filter narrowing the set below one page hides pagination and resets to page 1', async () => {
  const prs = thirty();
  prs[0].title = 'the only match';
  await mountWith(prs);
  await expect.element(pager()).toBeVisible();

  await page
    .elementLocator(
      document.querySelector(
        '.filter-bar .col-filter[data-col="title"]',
      ) as HTMLElement,
    )
    .fill('the only match');
  await expect.poll(rows).toBe(1);
  await expect.element(pager()).not.toBeVisible();
});
