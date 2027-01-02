import axe from 'axe-core';
import { afterEach, beforeEach, expect, test } from 'vitest';
import { page, userEvent } from 'vitest/browser';
import { render } from 'vitest-browser-svelte';
import {
  resetDashboardRead,
  settleDashboardRead,
} from '#lib/data/dashboard-read.svelte.js';
import { resetForgeCapabilities } from '#lib/data/forges.js';
import { teachShippedForges } from '#lib/data/forges-fixture.js';
import Branches from './+page.svelte';

// A Branches filter with nothing picked shows the value every row left by the
// other filters shares, in place of "All" (#8585).

const realFetch = window.fetch;
let saved: string[] = [];

const daysAgo = (days: number) =>
  new Date(Date.now() - days * 86_400_000).toISOString();

const row = (
  forge: string,
  fullName: string,
  advisories: string,
  days: number,
) => ({
  forge,
  fullName,
  url: `https://example.test/${fullName}`,
  branch: 'main',
  status: 'passed',
  commit: {
    sha: 'd98f3c2',
    subject: 'fix: a change',
    author: 'somebody',
    committedAt: daysAgo(days),
  },
  failingJobs: [],
  finishedAt: daysAgo(days),
  durationSeconds: 60,
  runUrl: `https://example.test/${fullName}/actions/runs/1`,
  staleSince: null,
  advisories: { state: advisories, count: 0 },
});

const ROWS = [
  row('github', 'acme/app', 'known', 60),
  row('forgejo', 'acme/infra', 'unknown', 10),
];

beforeEach(() => {
  saved = [];
  teachShippedForges();
  window.fetch = ((input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input instanceof Request ? input.url : input);
    if (url.includes('filter-state')) {
      if (init?.method && init.method !== 'GET') saved.push(String(init.body));
      return Promise.resolve(Response.json({}));
    }
    if (url.includes('secret-alerts'))
      return Promise.resolve(Response.json({ alerts: [] }));
    if (url.includes('vulnerability-reports'))
      return Promise.resolve(Response.json({ reports: [] }));
    if (url.includes('code-scanning-alerts'))
      return Promise.resolve(Response.json({ alerts: [] }));
    return new Promise<Response>(() => {});
  }) as typeof fetch;
});

afterEach(() => {
  window.fetch = realFetch;
  resetDashboardRead();
  resetForgeCapabilities();
  delete document.documentElement.dataset.theme;
  for (const cookie of document.cookie.split(';')) {
    const name = cookie.split('=')[0].trim();
    // biome-ignore lint/suspicious/noDocumentCookie: clearing test state
    if (name) document.cookie = `${name}=; max-age=0; path=/`;
  }
  localStorage.clear();
});

async function open() {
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
      counts: { failed: 0, running: 0, none: 0, passed: 2, total: 2 },
      branches: ROWS,
    },
  } as never);
  await render(Branches);
  await expect.poll(rows).toBe(2);
  // Until the other alert lists are read, every row is Unknown.
  await expect
    .poll(() => pill('mb-advisories', 'Unknown').textContent)
    .toContain('1');
}

const rows = () =>
  document.querySelectorAll('[data-testid="main-branch-row"]').length;
const pill = (group: string, name: string) =>
  [
    ...document.querySelectorAll<HTMLButtonElement>(
      `[aria-labelledby="${group}-label"] .filter-pill`,
    ),
  ].find((b) => b.textContent?.trim().startsWith(name)) as HTMLButtonElement;
const shown = (b: HTMLElement) => b.checkVisibility();
const checked = (b: HTMLElement) => b.getAttribute('aria-checked') === 'true';
const committed = () =>
  document.querySelector('select[data-col="committed"]') as HTMLSelectElement;

test('the forge of the Unknown rows is shown in place of All', async () => {
  await open();
  expect(shown(pill('mb-forge', 'All'))).toBe(true);
  await userEvent.click(pill('mb-advisories', 'Unknown'));
  await expect.poll(rows).toBe(1);

  await expect.poll(() => shown(pill('mb-forge', 'All'))).toBe(false);
  const forgejo = pill('mb-forge', 'Forgejo');
  expect(checked(forgejo)).toBe(true);
  expect(forgejo.tabIndex).toBe(0);
  expect(committed().value).toBe('43200');

  saved = [];
  await userEvent.click(forgejo);
  expect(rows()).toBe(1);
  expect(saved).toEqual([]);

  await userEvent.click(pill('mb-advisories', 'Any'));
  await expect.poll(rows).toBe(2);
  expect(checked(pill('mb-forge', 'All'))).toBe(true);
  expect(shown(pill('mb-forge', 'All'))).toBe(true);
  expect(committed().value).toBe('');
});

test('picking Any on the date filter keeps the shared range', async () => {
  await open();
  await userEvent.click(pill('mb-advisories', 'Unknown'));
  await expect.poll(() => committed().value).toBe('43200');
  saved = [];

  await userEvent.selectOptions(committed(), '');

  await expect.poll(() => committed().value).toBe('43200');
  expect(saved.join()).not.toContain('43200');
});

test('a status every row has is shown from the start, and is no pick', async () => {
  await open();
  expect(shown(pill('mb-status', 'All'))).toBe(false);
  expect(checked(pill('mb-status', 'Passing'))).toBe(true);
  saved = [];
  await userEvent.click(pill('mb-status', 'Passing'));
  expect(saved).toEqual([]);
  expect(rows()).toBe(2);
});

test('focus follows when the All being pressed gives way', async () => {
  await open();
  await userEvent.click(pill('mb-forge', 'Forgejo'));
  await page.getByRole('searchbox').fill('infra');
  await expect.poll(rows).toBe(1);
  await userEvent.click(pill('mb-forge', 'All'));

  await expect.poll(() => shown(pill('mb-forge', 'All'))).toBe(false);
  await expect
    .poll(() => document.activeElement)
    .toBe(pill('mb-forge', 'Forgejo'));
});

// The reset button goes with the message, so focus moves to the pill its group
// now shows as selected, not to the first one drawn.
test('a reset leaves focus on the value shown in place of All', async () => {
  await open();
  await userEvent.click(pill('mb-advisories', 'Has alerts'));
  await page.getByRole('searchbox').fill('infra');
  await expect.poll(rows).toBe(0);
  await userEvent.click(
    page.getByRole('button', { name: 'Show any alerts', exact: true }),
  );

  await expect.poll(rows).toBe(1);
  await expect
    .poll(() => document.activeElement)
    .toBe(pill('mb-advisories', 'Unknown'));
});

// Focus goes to the first selected pill, the Show group's All (#8877).
test('Clear filters leaves focus on the first selected pill', async () => {
  await open();
  await page.getByRole('searchbox').fill('infra');
  await expect.poll(rows).toBe(1);
  await userEvent.click(
    page.getByRole('button', { name: 'Clear filters' }).first(),
  );

  await expect.poll(rows).toBe(2);
  await expect.poll(() => document.activeElement).toBe(pill('mb-needs', 'All'));
});

test.each(['light', 'dark'])(
  'the shown values are axe clean and fit, %s',
  async (theme) => {
    document.documentElement.dataset.theme = theme;
    await open();
    await userEvent.click(pill('mb-advisories', 'Unknown'));
    await expect.poll(rows).toBe(1);
    for (const width of [390, 768, 1280]) {
      await page.viewport(width, 844);
      if (width === 390) document.getElementById('filters-button')?.click();
      await expect
        .poll(() => pill('mb-forge', 'Forgejo').getClientRects().length)
        .toBeGreaterThan(0);
      expect(shown(pill('mb-forge', 'All'))).toBe(false);
      expect(document.documentElement.scrollWidth).toBeLessThanOrEqual(width);
      const result = await axe.run(document.body, {
        runOnly: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'],
      });
      expect(
        result.violations.map((v) => v.id),
        `${width}px`,
      ).toEqual([]);
      if (width === 390) document.getElementById('filter-sheet-show')?.click();
    }
  },
);
