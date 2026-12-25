import axe from 'axe-core';
import { afterEach, beforeEach, expect, test } from 'vitest';
import { page } from 'vitest/browser';
import { render } from 'vitest-browser-svelte';
import '../style.css';
import Branches from '../routes/(app)/+page.svelte';
import {
  resetDashboardRead,
  settleDashboardRead,
} from './dashboard-read.svelte.js';

// Main branches draws its filter bar as the list pages do (#8476): search
// first, one label column, the picks under "Narrow to" and Clear filters in
// the result bar. A component test, because it is one page's own layout and
// the real stylesheet is loaded.

const realFetch = window.fetch;

const row = (name: string, author: string, minutes: number) => ({
  forge: 'foundry',
  fullName: `acme/${name}`,
  url: `https://example.test/acme/${name}`,
  branch: 'main',
  status: 'passed',
  commit: {
    sha: 'd98f3c2',
    subject: 'fix: a change',
    author,
    committedAt: new Date(Date.now() - minutes * 60_000).toISOString(),
  },
  failingJobs: [],
  finishedAt: new Date().toISOString(),
  durationSeconds: 60,
  runUrl: `https://example.test/acme/${name}/actions/runs/1`,
  staleSince: null,
});

const clearCookies = () => {
  for (const cookie of document.cookie.split(';')) {
    const name = cookie.split('=')[0].trim();
    // biome-ignore lint/suspicious/noDocumentCookie: clearing test state
    if (name) document.cookie = `${name}=; max-age=0; path=/`;
  }
};

const mount = async () => {
  settleDashboardRead({
    generatedAt: new Date().toISOString(),
    forges: [],
    repos: [],
    pullRequests: [],
    issues: [],
    firstRefreshDone: true,
    mainBranches: {
      generatedAt: new Date().toISOString(),
      forges: [],
      branches: [
        row('one', 'ann', 10),
        row('two', 'renovate[bot]', 600),
        row('three', 'ann', 5000),
      ],
    },
  } as never);
  await render(Branches);
  await expect.poll(rows).toBe(3);
};

beforeEach(() => {
  clearCookies();
  window.fetch = (() =>
    new Promise<Response>(() => {})) as unknown as typeof fetch;
});

afterEach(() => {
  window.fetch = realFetch;
  resetDashboardRead();
  clearCookies();
  localStorage.clear();
});

const rows = () =>
  document.querySelectorAll('[data-testid="main-branch-row"]').length;
const one = (selector: string) => {
  const el = document.querySelector<HTMLElement>(selector);
  if (!el) throw new Error(`${selector} missing`);
  return el;
};
const box = (selector: string) => one(selector).getBoundingClientRect();
const barLabel = (text: string) => {
  const el = [...document.querySelectorAll<HTMLElement>('.bar-label')].find(
    (label) => label.textContent?.trim() === text,
  );
  if (!el) throw new Error(`no "${text}" label`);
  return el.getBoundingClientRect();
};

test('at 1280px search leads the bar and the filters share one column', async () => {
  await page.viewport(1280, 844);
  await mount();
  const status = box('#mb-status-label');
  const pills = box('[aria-labelledby="mb-status-label"] .filter-pills');

  expect(one('.mb-bar').classList.contains('filter-bar')).toBe(true);
  expect((await axe.run(one('.mb-bar'))).violations).toEqual([]);
  expect(box('#mb-search').bottom).toBeLessThan(status.top);
  expect(barLabel('Search').left).toBeCloseTo(status.left, 0);
  expect(barLabel('Narrow to').left).toBeCloseTo(status.left, 0);
  // The search row is not held to the column: the box starts after its label
  // and takes what Sort leaves (#5896).
  expect(box('#mb-search').left - barLabel('Search').right).toBeCloseTo(10, 0);
  expect(box('#mb-author-filter').left).toBeCloseTo(pills.left, 0);
  // A pick holds a short name, as wide as the Committed select at most.
  expect(box('#mb-author-filter').width).toBeLessThanOrEqual(180);
  // Clear filters ends the search row (#5896).
  expect(box('.search-actions .clear-filters').bottom).toBeLessThan(status.top);
  expect(box('.search-actions .clear-filters').left).toBeGreaterThan(
    box('#mb-search').right,
  );
});

test('slash focuses the search, and the box says so', async () => {
  await page.viewport(1280, 844);
  await mount();
  expect(one('.mb-bar .search-hint').textContent).toBe('/');
  expect(one('#mb-search').getAttribute('aria-keyshortcuts')).toBe('/');

  document.dispatchEvent(new KeyboardEvent('keydown', { key: '/' }));

  expect(document.activeElement?.id).toBe('mb-search');
});

test('at 390px the sheet names the Author filter', async () => {
  await page.viewport(390, 844);
  await mount();
  one('#filters-button').click();

  await expect
    .poll(() =>
      [...document.querySelectorAll<HTMLElement>('.sheet-field-label')]
        .filter((label) => label.checkVisibility())
        .map((label) => label.textContent?.trim()),
    )
    .toEqual(['Author']);
});

test('Sort follows the search box on its row, out of the header (#5896)', async () => {
  await page.viewport(1280, 900);
  await mount();

  const row = document.querySelector(
    '.mb-bar > .filter-bar-top',
  ) as HTMLElement;
  expect(
    [...row.querySelectorAll('#mb-search, #mb-sort-select')].map((e) => e.id),
  ).toEqual(['mb-search', 'mb-sort-select']);
  expect(document.querySelector('.mb-header select')).toBeNull();
  const search = row.querySelector('#mb-search')!.getBoundingClientRect();
  const sort = row.querySelector('#mb-sort-select')!.getBoundingClientRect();
  expect(sort.left).toBeGreaterThan(search.right);
  expect(Math.abs(sort.top - search.top)).toBeLessThan(2);
});
