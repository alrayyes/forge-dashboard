import axe from 'axe-core';
import { afterEach, beforeEach, expect, test } from 'vitest';
import { page, userEvent } from 'vitest/browser';
import { render } from 'vitest-browser-svelte';
import Branches from '../routes/(app)/+page.svelte';
import {
  resetDashboardRead,
  settleDashboardRead,
} from './dashboard-read.svelte.js';

// Main branches draws its rows in pages of 10, 25, 50 or 100, sorted by latest
// commit, status or repository, with a result count (#6162). It is the page's
// own behaviour, so it is tested with no server behind it.

const realFetch = window.fetch;

const number = (n: number) => String(n).padStart(2, '0');

// r01 has the newest commit. r25, r26 and so on have the oldest.
const row = (n: number) => ({
  forge: 'foundry',
  fullName: `acme/r${number(n)}`,
  url: `https://example.test/acme/r${number(n)}`,
  branch: 'main',
  status: n === 28 ? 'failed' : 'passed',
  commit: {
    sha: 'd98f3c2',
    subject: 'fix: a change',
    author: 'somebody',
    committedAt: new Date(Date.UTC(2026, 9, 1) - n * 60_000).toISOString(),
  },
  failingJobs: [],
  finishedAt: new Date().toISOString(),
  durationSeconds: 60,
  runUrl: `https://example.test/acme/r${number(n)}/actions/runs/1`,
  staleSince: null,
});

const mount = async (count = 30) => {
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
      branches: Array.from({ length: count }, (_, i) => row(i + 1)),
    },
  } as never);
  await render(Branches);
  await expect.poll(() => names().length).toBeGreaterThan(0);
};

const clearCookies = () => {
  for (const cookie of document.cookie.split(';')) {
    const name = cookie.split('=')[0].trim();
    // biome-ignore lint/suspicious/noDocumentCookie: clearing test state
    if (name) document.cookie = `${name}=; max-age=0; path=/`;
  }
};

beforeEach(async () => {
  clearCookies();
  await page.viewport(1280, 844);
  window.fetch = (() =>
    new Promise<Response>(() => {})) as unknown as typeof fetch;
});

afterEach(() => {
  window.fetch = realFetch;
  resetDashboardRead();
  clearCookies();
  localStorage.clear();
});

const names = () =>
  [...document.querySelectorAll('.mb-repo')].map((a) => a.textContent?.trim());
const count = () =>
  document.querySelector('.result-count')?.textContent?.trim();
const current = () =>
  document.querySelector('[aria-current="page"].pagination-page')?.textContent;
const button = (name: string) =>
  page.getByRole('button', { name, exact: true });
const sort = () => page.getByRole('combobox', { name: 'Sort branches by' });
const size = () => page.getByRole('combobox', { name: 'Results per page' });
const search = () => page.getByRole('searchbox');

test('draws 25 rows, the count, and the rest on the next page', async () => {
  await mount();

  expect(names()).toHaveLength(25);
  expect(names()[0]).toBe('acme/r01');
  expect(count()).toBe('30 repositories');

  await button('Next').click();

  expect(names()).toEqual(
    [26, 27, 28, 29, 30].map((n) => `acme/r${number(n)}`),
  );
  await expect
    .poll(() => document.getElementById('mb-pagination-live')?.textContent)
    .toBe('Page 2 of 2');
});

test('offers 10, 25, 50 and 100 rows a page, and a change starts over', async () => {
  await mount();
  const select = size().element() as HTMLSelectElement;
  expect([...select.options].map((o) => o.value)).toEqual([
    '10',
    '25',
    '50',
    '100',
  ]);

  await button('Next').click();
  await size().selectOptions('10');

  expect(current()).toBe('1');
  expect(names()).toHaveLength(10);

  // One page is left, and the select stays to pick another size.
  await size().selectOptions('50');
  expect(names()).toHaveLength(30);
  await expect.element(size()).toBeVisible();
});

test('a short list draws no pager', async () => {
  await mount(3);

  expect(document.querySelector('.pagination')).toBeNull();
});

test('sorts by latest commit, status or repository, from page 1', async () => {
  await mount();
  await button('Next').click();

  await sort().selectOptions('status');

  expect(current()).toBe('1');
  expect(names()[0]).toBe('acme/r28');

  await button('Next').click();
  await sort().selectOptions('repo');

  expect(current()).toBe('1');
  expect(names()[0]).toBe('acme/r01');
});

test('a search or a filter starts over at page 1', async () => {
  await mount();

  await button('Next').click();
  await search().fill('acme/r');
  expect(current()).toBe('1');

  await button('Next').click();
  await userEvent.click(
    document.querySelector(
      '.filter-controls [data-status="passed"]',
    ) as Element,
  );
  expect(current()).toBe('1');
  expect(count()).toBe('29 of 30 repositories');

  await button('Next').click();
  await button('Clear filters').click();
  expect(current()).toBe('1');
});

test('keeps the sort for the next visit, and Clear filters leaves it', async () => {
  await mount();
  await sort().selectOptions('status');
  await search().fill('acme');
  await button('Clear filters').click();

  expect((sort().element() as HTMLSelectElement).value).toBe('status');
  const cookie = decodeURIComponent(document.cookie);
  expect(cookie).toContain('"sort":"status"');
});

for (const width of [390, 768, 1280]) {
  test(`at ${width}px nothing overflows and axe finds nothing`, async () => {
    await page.viewport(width, 844);
    await mount();

    expect(document.documentElement.scrollWidth).toBeLessThanOrEqual(width);
    const results = await axe.run(document.body, {
      runOnly: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'],
    });
    expect(results.violations.map((v) => v.id)).toEqual([]);
  });
}

test('at 400% text on a 320px screen the bar stays inside', async () => {
  await page.viewport(320, 844);
  await mount();
  const style = document.head.appendChild(document.createElement('style'));
  style.textContent = 'html { font-size: 400% }';

  const wide = [...document.querySelectorAll('.mb-bar *')]
    .filter((e) => e.getBoundingClientRect().right > window.innerWidth + 1)
    .map((e) => `${e.tagName}.${e.className}`);
  style.remove();
  expect(wide).toEqual([]);
});
