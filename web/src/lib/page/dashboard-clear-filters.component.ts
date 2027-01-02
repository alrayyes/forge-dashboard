import axe from 'axe-core';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { page } from 'vitest/browser';
import { render } from 'vitest-browser-svelte';
import generated from '../../../../tests/generated/forge-capabilities.json';
import { resetForgeCapabilities } from '../data/forges';
import { teachShippedForges } from '../data/forges-fixture';
import Dashboard from './Dashboard.svelte';

// The "Clear filters" button: always drawn, disabled with nothing active,
// enabled once a shared filter or a CI pill is, and one click
// resets the title box, group-by and CI pill (and turns Hide Dependency
// Dashboard on the issues board). The real Dashboard is mounted over a
// stand-in answer from /api/v1/dashboard, with the app's styles. Moved from
// tests/dashboard.spec.ts, "Clear filters button (#354)" (#5931). The reload
// persistence test stays in e2e: it needs a real reload.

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
  // The filters are kept in a cookie, so a pill chosen in one test would
  // still be on in the next.
  for (const cookie of document.cookie.split(';')) {
    const name = cookie.split('=')[0].trim();
    if (name) document.cookie = `${name}=; max-age=0; path=/`;
  }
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
const stamp = new Date(now).toISOString();

const PR_ONE = {
  forge: 'github',
  repo: 'alrayyes/forge-dashboard',
  number: 1,
  title: 'Add NTP alarm',
  url: 'https://example.com/1',
  author: 'ryan',
  draft: false,
  labels: [],
  createdAt: stamp,
  updatedAt: stamp,
  ci: 'success',
};
const PR_TWO = {
  forge: 'github',
  repo: 'alrayyes/wiki',
  number: 2,
  title: 'Fix build',
  url: 'https://example.com/2',
  author: 'someone-else',
  draft: false,
  labels: [],
  createdAt: stamp,
  updatedAt: stamp,
  ci: 'failure',
};
const PR_THREE = { ...PR_TWO, number: 4, title: 'Fix lint' };
const DEPENDENCY_DASHBOARD_ISSUE = {
  forge: 'github',
  repo: 'alrayyes/forge-dashboard',
  number: 3,
  title: 'Dependency Dashboard',
  url: 'https://example.com/3',
  author: 'renovate[bot]',
  labels: [],
  createdAt: stamp,
  updatedAt: stamp,
  housekeeping: true,
};

const OTHER_ISSUE = {
  ...DEPENDENCY_DASHBOARD_ISSUE,
  number: 5,
  title: 'Add a sensor',
  housekeeping: false,
};
const MILESTONE_ISSUE = {
  ...OTHER_ISSUE,
  number: 6,
  title: 'Fix the pump',
  milestone: {
    number: 1,
    title: 'v1',
    state: 'open',
    dueOn: null,
    openCount: 1,
    closedCount: 0,
    complete: true,
    url: 'https://example.com/m/1',
  },
};

async function mountWith(
  view: 'issues' | 'pulls',
  pullRequests: object[],
  issues: object[] = [DEPENDENCY_DASHBOARD_ISSUE],
  // The count line once drawn: the Dependency Dashboard row is hidden.
  count = '0 of 1 issue',
) {
  answer = {
    generatedAt: stamp,
    forges: [
      {
        forge: 'github',
        reachable: true,
        repoCount: 2,
        capabilities: { ...table.forges.github },
      },
    ],
    repos: [],
    pullRequests,
    issues,
    openIssueCount: 0,
    readIntervalSeconds: 30,
  };
  await page.viewport(1280, 900);
  await render(Dashboard, { view });
  // The first read has landed once the board draws what it answered.
  if (view === 'pulls')
    await expect.poll(prRows, { timeout: 5000 }).toBe(pullRequests.length);
  else {
    await expect
      .poll(() => document.querySelector('#result-count')?.textContent?.trim())
      .toBe(count);
  }
}

const clearButton = () =>
  document.querySelector('#clear-filters-button') as HTMLButtonElement;
const titleBox = () =>
  document.querySelector(
    '.filter-bar .col-filter[data-col="title"]',
  ) as HTMLInputElement;
const pill = (group: string, name: string) =>
  document.querySelector(
    `.quick-pills[data-group="${group}"] [data-pill="${name}"]`,
  ) as HTMLElement;
const groupSelect = () =>
  document.querySelector('#shared-group-select') as HTMLSelectElement;
const prRows = () => document.querySelectorAll('#pr-rows > .row').length;
const issueRows = () => document.querySelectorAll('#issue-rows > .row').length;
const hideToggle = () =>
  document.querySelector('#issue-hide-dependency-dashboard') as HTMLElement;

test('is drawn but disabled with no filters active, so it never moves (#6171)', async () => {
  await mountWith('pulls', [PR_ONE, PR_TWO]);

  await expect.element(clearButton()).toBeVisible();
  await expect.element(clearButton()).toBeDisabled();
});

test('becomes enabled once a shared filter is active, and stays enabled for a CI pill alone too', async () => {
  await mountWith('pulls', [PR_ONE, PR_TWO]);

  await page.elementLocator(titleBox()).fill('alarm');
  await expect.element(clearButton()).toBeVisible();
  await expect.element(clearButton()).toBeEnabled();

  const results = await axe.run(document.body, {
    runOnly: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'],
  });
  expect(results.violations.map((v) => v.id)).toEqual([]);

  await page.elementLocator(titleBox()).fill('');
  await expect.element(clearButton()).toBeVisible();
  await expect.element(clearButton()).toBeDisabled();

  await page.elementLocator(pill('ci', 'failing')).click();
  await expect.element(clearButton()).toBeVisible();
  await expect.element(clearButton()).toBeEnabled();
});

test('grouping the issues by milestone alone does not mark the list filtered (#8687)', async () => {
  await mountWith(
    'issues',
    [PR_ONE, PR_TWO],
    [MILESTONE_ISSUE, OTHER_ISSUE],
    '2 issues',
  );

  await page.elementLocator(groupSelect()).selectOptions('milestone');

  await expect
    .poll(() => document.querySelector('.milestone-heading'))
    .not.toBeNull();
  expect(document.querySelector<HTMLElement>('#result-tag')?.hidden).toBe(true);
  await expect.element(clearButton()).toBeDisabled();
});

test('clicking resets every shared filter, group-by and the CI pill in one action, re-renders the board, and disables itself again', async () => {
  // A second failing PR keeps two rows after the pill, so the title box is
  // still offered (#3823).
  await mountWith('pulls', [PR_ONE, PR_TWO, PR_THREE]);
  // The pill goes first: once the title leaves only failing rows, the pill
  // would show what All shows and is no longer offered (#3669). Grouping is
  // picked first: the select is not drawn once the filters leave one repo
  // (#4680).
  await page.elementLocator(groupSelect()).selectOptions('repo');
  await page.elementLocator(pill('ci', 'failing')).click();
  await page.elementLocator(titleBox()).fill('build');
  // Title and the pill together leave the failing "Fix build" PR (#1427: a
  // combination that matched nothing is no longer offered).
  await expect.poll(prRows).toBe(1);

  await expect.element(clearButton()).toBeEnabled();
  await page.elementLocator(clearButton()).click();

  await expect.element(clearButton()).toBeVisible();
  await expect.element(clearButton()).toBeDisabled();
  await expect.element(titleBox()).toHaveValue('');
  await expect.element(groupSelect()).toHaveValue('');
  await expect
    .element(pill('ci', 'all'))
    .toHaveAttribute('aria-checked', 'true');
  // All three PRs are back (no title/pill filter).
  await expect.poll(prRows).toBe(3);
});

test('on the issues page, clicking it also re-checks Hide Dependency Dashboard', async () => {
  await mountWith('issues', [PR_ONE, PR_TWO]);
  await page.elementLocator(hideToggle()).click();
  await expect.element(hideToggle()).toHaveAttribute('aria-pressed', 'false');
  await expect.poll(issueRows).toBe(1);

  await page.getByRole('button', { name: 'Clear filters' }).click();

  await expect.element(hideToggle()).toHaveAttribute('aria-pressed', 'true');
  await expect.poll(issueRows).toBe(0);
});
