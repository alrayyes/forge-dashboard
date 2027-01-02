import axe from 'axe-core';
import { afterEach, beforeEach, expect, test } from 'vitest';
import { page } from 'vitest/browser';
import { render } from 'vitest-browser-svelte';
import {
  resetDashboardRead,
  settleDashboardRead,
} from '#lib/data/dashboard-read.svelte.js';
import {
  registerForgeCapabilities,
  resetForgeCapabilities,
} from '#lib/data/forges.js';
import Branches from './+page.svelte';

// Main branches on a phone keeps its status, forge and advisory pills behind
// the shared Filters sheet, with the Filters button the list pages have (#6820).
// Layout, focus and the sheet's move-in and move-out are one page's own
// behaviour, so a component test sees them with no server behind it.

const realFetch = window.fetch;

const row = (fullName: string, status: string) => ({
  forge: 'foundry',
  fullName,
  url: `https://example.test/${fullName}`,
  branch: 'main',
  status,
  commit: {
    sha: 'd98f3c2',
    subject: 'fix: a change',
    author: 'somebody',
    committedAt: new Date().toISOString(),
  },
  failingJobs: [],
  finishedAt: new Date().toISOString(),
  durationSeconds: 60,
  runUrl: `https://example.test/${fullName}/actions/runs/1`,
  staleSince: null,
});

const branches = [
  row('acme/one', 'passed'),
  row('acme/two', 'failed'),
  row('acme/three', 'failed'),
];

beforeEach(() => {
  window.fetch = (() =>
    new Promise<Response>(() => {})) as unknown as typeof fetch;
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
      counts: { failed: 2, running: 0, none: 0, passed: 1, total: 3 },
      branches,
    },
  } as never);
});

afterEach(() => {
  window.fetch = realFetch;
  resetDashboardRead();
  resetForgeCapabilities();
  for (const cookie of document.cookie.split(';')) {
    const name = cookie.split('=')[0].trim();
    // biome-ignore lint/suspicious/noDocumentCookie: clearing test state
    if (name) document.cookie = `${name}=; max-age=0; path=/`;
  }
  localStorage.clear();
});

const rows = () =>
  document.querySelectorAll('[data-testid="main-branch-row"]').length;
const button = () => document.getElementById('filters-button');
const sheet = () =>
  document.getElementById('filter-sheet') as HTMLDialogElement;
const shown = (el: Element | null) => !!el && el.getClientRects().length > 0;
const failing = () =>
  [...document.querySelectorAll<HTMLButtonElement>('.filter-pill')].find((b) =>
    b.textContent?.includes('Failing'),
  );

test('a phone gets a 44px Filters button and no pills in the page', async () => {
  await page.viewport(390, 844);
  await render(Branches);
  await expect.poll(rows).toBe(3);

  expect(shown(button())).toBe(true);
  expect(button()?.getBoundingClientRect().height).toBeGreaterThanOrEqual(44);
  expect(shown(failing() ?? null)).toBe(false);
});

test('the sheet holds the pills while it is open and gives them back on close', async () => {
  await page.viewport(390, 844);
  await render(Branches);
  await expect.poll(rows).toBe(3);

  button()?.click();
  expect(sheet().open).toBe(true);
  expect(button()?.getAttribute('aria-expanded')).toBe('true');
  expect(shown(failing() ?? null)).toBe(true);
  expect(sheet().contains(failing() ?? null)).toBe(true);

  failing()?.click();
  await expect.poll(rows).toBe(2);
  expect(button()?.textContent?.trim()).toBe('Filters (1)');
  expect(document.getElementById('filter-sheet-show')?.textContent).toBe(
    'Show 2 results',
  );

  const closed = new Promise((done) =>
    sheet().addEventListener('close', done, { once: true }),
  );
  document.getElementById('filter-sheet-show')?.click();
  await closed;
  expect(sheet().contains(failing() ?? null)).toBe(false);
  expect(document.activeElement).toBe(button());
});

test('the sheet is axe clean and Clear filters empties the filter', async () => {
  await page.viewport(390, 844);
  await render(Branches);
  await expect.poll(rows).toBe(3);
  button()?.click();
  failing()?.click();
  await expect.poll(rows).toBe(2);

  const result = await axe.run(document.body, {
    runOnly: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'],
  });
  expect(result.violations.map((v) => v.id)).toEqual([]);

  document.getElementById('filter-sheet-clear')?.click();
  await expect.poll(rows).toBe(3);
});

test('a desktop window keeps the pills in the page, and Filters opens no sheet', async () => {
  await page.viewport(1280, 844);
  await render(Branches);
  await expect.poll(rows).toBe(3);

  expect(button()?.hasAttribute('aria-haspopup')).toBe(false);
  expect(shown(failing() ?? null)).toBe(true);
});

test('Clear filters with the sheet shut leaves focus on the Filters button', async () => {
  await page.viewport(390, 844);
  await render(Branches);
  await expect.poll(rows).toBe(3);
  button()?.click();
  failing()?.click();
  const closed = new Promise((done) =>
    sheet().addEventListener('close', done, { once: true }),
  );
  document.getElementById('filter-sheet-show')?.click();
  await closed;

  document.getElementById('clear-filters-button')?.click();
  await expect.poll(rows).toBe(3);
  await expect.poll(() => document.activeElement).toBe(button());
});

test('Clear filters in the open sheet leaves focus on a pill inside it', async () => {
  await page.viewport(390, 844);
  await render(Branches);
  await expect.poll(rows).toBe(3);
  button()?.click();
  failing()?.click();

  document.getElementById('filter-sheet-clear')?.click();
  await expect.poll(() => sheet().contains(document.activeElement)).toBe(true);
});

test("each forge pill carries its forge's mark, in the sheet too", async () => {
  registerForgeCapabilities([
    { forge: 'foundry', capabilities: { brandMark: 'forgejo' } },
    { forge: 'citadel', capabilities: { brandMark: 'github' } },
  ] as never);
  // One forge gets no pill of its own, so the rows need a second one.
  const second = { ...row('acme/four', 'passed'), forge: 'citadel' };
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
      counts: { failed: 2, running: 0, none: 0, passed: 2, total: 4 },
      branches: [...branches, second],
    },
  } as never);
  await page.viewport(390, 844);
  await render(Branches);
  await expect.poll(rows).toBe(4);
  button()?.click();

  expect(
    sheet().querySelector('[aria-labelledby="mb-forge-label"] svg.forge-mark'),
  ).not.toBeNull();
});
