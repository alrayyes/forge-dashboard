import axe from 'axe-core';
import { afterEach, beforeEach, expect, test } from 'vitest';
import { page } from 'vitest/browser';
import { render } from 'vitest-browser-svelte';
import {
  resetDashboardRead,
  settleDashboardRead,
} from '#lib/data/dashboard-read.svelte.js';
import { resetForgeCapabilities } from '#lib/data/forges.js';
import { teachShippedForges } from '#lib/data/forges-fixture.js';
import { AXE_TAGS } from '#lib/dialogs/dialog-axe.js';
import Insights from './+page.svelte';

// The Insights filter bar is the list pages' one (#8418): Search, Forge and a
// single Narrow to row, with Search alone on the page on a phone.

const realFetch = window.fetch;

// Two forges, repos, authors and labels, so every filter has something to offer.
const pull = (forge: string, repo: string, author: string, label: string) => ({
  forge,
  repo,
  number: 1,
  title: `Pull by ${author}`,
  url: 'https://example.test/1',
  author,
  labels: [{ name: label, color: 'ededed' }],
  createdAt: new Date().toISOString(),
  updatedAt: new Date().toISOString(),
  ci: 'success',
});

async function open(width: number, scheme: 'light' | 'dark' = 'light') {
  document.documentElement.setAttribute('data-theme', scheme);
  await page.viewport(width, 900);
  const items = [
    pull('github', 'acme/widgets', 'alex', 'bug'),
    pull('forgejo', 'acme/gadgets', 'sam', 'docs'),
  ];
  settleDashboardRead({
    generatedAt: new Date().toISOString(),
    forges: [],
    pullRequests: items,
    // The dropdowns list what the shown tab has, so both tabs have the two.
    issues: items,
    repos: [],
    firstRefreshDone: true,
  } as never);
  await render(Insights);
  await document.fonts.ready;
}

beforeEach(() => {
  // The server names the forges set up, and only they draw the group.
  teachShippedForges();
  localStorage.clear();
  window.fetch = (() =>
    Promise.resolve(
      new Response('{}', { status: 404 }),
    )) as unknown as typeof fetch;
});

afterEach(() => {
  window.fetch = realFetch;
  resetDashboardRead();
  resetForgeCapabilities();
  document.documentElement.removeAttribute('data-theme');
});

const box = (el: Element) => el.getBoundingClientRect();
const find = (selector: string) =>
  document.querySelector(selector) as HTMLElement;
const shown = (el: Element) => el.checkVisibility();
// The row labels on screen, top to bottom.
const rowLabels = () =>
  [
    ...document.querySelectorAll<HTMLElement>(
      '.filter-bar .filter-group-label',
    ),
  ].filter(shown);
const names = () => rowLabels().map((l) => l.textContent?.trim());
const label = (name: string) =>
  rowLabels().find((l) => l.textContent?.trim() === name) as HTMLElement;

const SEARCH = '#insights-title-filter';
const FORGE = '.filter-pill[data-forge-pill=""]';
const PICKERS = ['repo', 'author', 'label'].map(
  (key) => `#shared-${key}-filter button`,
);
const TOGGLE = '#issue-hide-dependency-dashboard';
const toTab = (name: string) => page.getByRole('tab', { name }).click();
// The open tab outlives a test in the address, so each one picks its own.
const ready = async () => {
  await toTab('Issues');
  await expect.poll(names).toEqual(['Search', 'Forge', 'Narrow to']);
};
// Not an exact name: the button counts the filters on, and they outlive a test.
const openSheet = () => page.getByRole('button', { name: /^Filters/ }).click();

for (const width of [1280, 768]) {
  test(`at ${width}px the bar is three labelled rows`, async () => {
    await open(width);
    await ready();
    const lefts = rowLabels().map((l) => box(l).left);
    expect(new Set(lefts).size).toBe(1);
    const column = box(find(SEARCH)).left;
    expect(box(find(FORGE)).left).toBe(column);
    expect(box(find(PICKERS[0])).left).toBe(column);
    for (const selector of [SEARCH, FORGE, ...PICKERS, TOGGLE]) {
      expect(box(find(selector)).height, selector).toBe(32);
    }
    expect(box(find('#clear-filters-button')).height).toBe(32);
  });
}

test('the pickers and the pill share the Narrow to row', async () => {
  await open(1280);
  await ready();
  const tops = [...PICKERS, TOGGLE].map((s) => box(find(s)).top);
  expect(new Set(tops).size).toBe(1);
  expect(find(TOGGLE).textContent?.trim()).toBe('Hide Dependency Dashboard');
});

test('the pill is on the Issues tab only', async () => {
  await open(1280);
  await ready();
  expect(shown(find(TOGGLE))).toBe(true);
  await toTab('Pull requests');
  await expect.poll(() => shown(find(TOGGLE))).toBe(false);
  expect(names()).toEqual(['Search', 'Forge', 'Narrow to']);
});

const hidePickers = (...keys: string[]) => {
  for (const key of keys) find(`#shared-${key}-filter`).hidden = true;
};

test('Narrow to stays while any one of its controls does', async () => {
  await open(1280);
  await ready();
  hidePickers('repo');
  expect(names()).toContain('Narrow to');
  hidePickers('author', 'label');
  expect(names()).toContain('Narrow to');
});

test('Narrow to goes once all its controls have', async () => {
  await open(1280);
  await ready();
  await toTab('Pull requests');
  await expect.poll(() => shown(find(TOGGLE))).toBe(false);
  hidePickers('repo', 'author', 'label');
  expect(names()).toEqual(['Search', 'Forge']);
});

test('a filter set on one tab is still set on the other', async () => {
  await open(1280);
  await ready();
  await page.getByLabelText('Filter by title').fill('Pull');
  await toTab('Pull requests');
  await expect
    .element(page.getByLabelText('Filter by title'))
    .toHaveValue('Pull');
});

test('on a phone Search stays on the page and the rest is in the sheet', async () => {
  await open(390);
  await expect.poll(() => shown(find(SEARCH))).toBe(true);
  expect(box(find(SEARCH)).height).toBeGreaterThanOrEqual(44);
  for (const selector of [FORGE, ...PICKERS, TOGGLE]) {
    expect(shown(find(selector)), selector).toBe(false);
  }
  await toTab('Issues');
  await openSheet();
  const sheet = find('#filter-sheet');
  await expect.poll(() => shown(find(TOGGLE))).toBe(true);
  expect(sheet.contains(find(SEARCH))).toBe(false);
  for (const selector of [FORGE, ...PICKERS, TOGGLE]) {
    expect(sheet.contains(find(selector)), selector).toBe(true);
    expect(box(find(selector)).height, selector).toBeGreaterThanOrEqual(32);
  }
  for (const name of ['Repository', 'Author', 'Label']) {
    await expect
      .element(page.getByText(name, { exact: true }).first())
      .toBeVisible();
  }
  const body = find('#filter-sheet-body');
  expect(body.scrollWidth).toBeLessThanOrEqual(body.clientWidth);
});

for (const width of [320, 390, 768, 1280]) {
  for (const scheme of ['light', 'dark'] as const) {
    test(`${width}px, ${scheme}: axe finds nothing and nothing scrolls sideways`, async () => {
      await open(width, scheme);
      await expect.poll(() => shown(find(SEARCH))).toBe(true);
      const root = document.documentElement;
      expect(root.scrollWidth).toBeLessThanOrEqual(root.clientWidth);
      const result = await axe.run(find('.filter-bar'), { runOnly: AXE_TAGS });
      expect(result.violations.map((v) => v.id)).toEqual([]);
    });
  }
}
