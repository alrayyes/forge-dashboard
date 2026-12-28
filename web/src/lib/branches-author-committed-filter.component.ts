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

// Main branches filters by the newest commit's author and its age (#6163).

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
const authorButton = () =>
  page.getByRole('button', { name: /Filter by author/ });
const committed = () =>
  page.getByRole('combobox', { name: 'Filter by committed' });
const saved = () =>
  JSON.parse(
    decodeURIComponent(
      document.cookie.match(/forge-board-filters=([^;]*)/)?.[1] ?? '%7B%7D',
    ),
  ).branches ?? {};

test('picks authors by name, with counts and a bot tag, and saves them', async () => {
  await page.viewport(1280, 844);
  await mount();

  await authorButton().click();
  const bot = page.getByRole('checkbox', { name: /renovate bot 1/ });
  await expect
    .element(page.getByRole('checkbox', { name: /ann 2/ }))
    .toBeVisible();
  await bot.click();

  await expect.poll(rows).toBe(1);
  expect(saved().author).toBe('foundry:renovate[bot]');
});

test('Committed offers four ages and narrows the list', async () => {
  await page.viewport(1280, 844);
  await mount();
  const select = committed().element() as HTMLSelectElement;

  expect([...select.options].map((o) => o.text.trim())).toEqual([
    'Committed',
    '< 1 hour',
    '< 24 hours',
    '< 7 days',
    '< 30 days',
  ]);
  await committed().selectOptions('1440');

  await expect.poll(rows).toBe(2);
  expect(saved().committed).toBe('1440');

  await page.getByRole('button', { name: 'Clear filters' }).click();
  await expect.poll(rows).toBe(3);
  expect(select.value).toBe('');
});

test('a saved pick is applied on the next visit', async () => {
  await page.viewport(1280, 844);
  // biome-ignore lint/suspicious/noDocumentCookie: seeding test state
  document.cookie = `forge-board-filters=${encodeURIComponent(
    JSON.stringify({ branches: { author: 'foundry:ann', committed: '60' } }),
  )}; path=/`;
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
      branches: [row('one', 'ann', 10), row('two', 'bo', 10)],
    },
  } as never);
  await render(Branches);

  await expect.poll(rows).toBe(1);
  expect((committed().element() as HTMLSelectElement).value).toBe('60');
  await expect.element(authorButton()).toHaveTextContent('ann');
});

test('Committed is not drawn when no row is in any range', async () => {
  await page.viewport(1280, 844);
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
      // No author either, so the Narrow to row has nothing in it.
      branches: [row('old', '', 60 * 24 * 90)],
    },
  } as never);
  await render(Branches);
  await expect.poll(rows).toBe(1);

  expect(committed().query()).toBeNull();
  const narrow = [...document.querySelectorAll<HTMLElement>('.bar-label')].find(
    (label) => label.textContent?.trim() === 'Narrow to',
  );
  expect(narrow?.checkVisibility()).toBe(false);
});

test('the search names what it searches', async () => {
  await page.viewport(1280, 844);
  await mount();
  const name = 'Search repos, commit messages, authors, jobs';

  await expect
    .element(page.getByRole('searchbox', { name }))
    .toHaveAttribute('placeholder', name);
});

test('at 390px the two filters are in the Filters sheet', async () => {
  await page.viewport(390, 844);
  await mount();
  expect(authorButton().query()).toBeNull();

  const trigger = document.getElementById(
    'filters-button',
  ) as HTMLButtonElement;
  trigger.click();
  await committed().selectOptions('1440');
  await authorButton().click();
  await page.getByRole('checkbox', { name: /ann/ }).click();

  await expect.poll(rows).toBe(1);
  await expect.poll(() => trigger.textContent?.trim()).toBe('Filters (2)');
  document.getElementById('filter-sheet-clear')?.click();
  await expect.poll(rows).toBe(3);
});

for (const width of [390, 1280]) {
  test(`at ${width}px nothing overflows and axe finds nothing`, async () => {
    await page.viewport(width, 844);
    await mount();
    if (width === 390)
      (document.getElementById('filters-button') as HTMLElement).click();
    await authorButton().click();

    expect(document.documentElement.scrollWidth).toBeLessThanOrEqual(width);
    const results = await axe.run(document.body, {
      runOnly: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'],
    });
    expect(results.violations.map((v) => v.id)).toEqual([]);
  });
}
