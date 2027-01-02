import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { page } from 'vitest/browser';
import { render } from 'vitest-browser-svelte';
import generated from '../../../../tests/generated/forge-capabilities.json';
import { resetForgeCapabilities } from '../data/forges';
import { teachShippedForges } from '../data/forges-fixture';
import Dashboard from './Dashboard.svelte';

// #1427: the Repo, Author and Label choices on the Pull requests page offer
// only what the list being shown has. The board's own filters (a quick pill,
// the CI pills, Auto-merge) narrow that list, so they narrow these choices
// too; picking an author must never leave an empty list. The real Dashboard
// is mounted over a stand-in answer from /api/v1/dashboard, with the app's
// styles. Moved whole from tests/filter-choices-board.spec.ts (#5931): the
// page only reads the dashboard, so the component proves the same things.
// https://github.com/alrayyes/forge-dashboard/issues/1427

const table = generated as { forges: Record<string, object> };

const realFetch = window.fetch;
let unstubbed: string[] = [];

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });

// The filters are kept in a cookie that the next test would read too.
function forgetState() {
  sessionStorage.clear();
  localStorage.clear();
  for (const cookie of document.cookie.split(';')) {
    const name = cookie.split('=')[0].trim();
    if (name) document.cookie = `${name}=; max-age=0; path=/`;
  }
}

const stamp = new Date().toISOString();

const pr = (
  number: number,
  author: string,
  repo: string,
  label: string,
  extra: Record<string, unknown> = {},
) => ({
  forge: 'github',
  repo,
  number,
  title: `Pull request ${number}`,
  url: `https://example.com/pull/${number}`,
  author,
  draft: false,
  ci: 'success',
  labels: [{ name: label, color: 'ededed' }],
  createdAt: stamp,
  updatedAt: stamp,
  mergeStatus: 'mergeable',
  ...extra,
});

// alice's pull request fails CI in alrayyes/app with label "bug" and has
// auto-merge on. bob's passes, in alrayyes/lib with label "docs", with
// auto-merge off.
const PRS = [
  pr(1, 'alice', 'alrayyes/app', 'bug', {
    ci: 'failure',
    autoMergeEnabled: true,
  }),
  pr(2, 'bob', 'alrayyes/lib', 'docs', {
    ci: 'success',
    autoMergeEnabled: false,
    authorIsMe: false,
  }),
];

beforeEach(async () => {
  // The page keeps its last answer in the tab and draws it before the first
  // read, so a test starts with none.
  forgetState();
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
  const answer = {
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
    pullRequests: PRS,
    issues: [],
    openIssueCount: 0,
    hiddenDrafts: 0,
    readIntervalSeconds: 30,
  };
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
  await page.viewport(1280, 900);
  await render(Dashboard, { view: 'pulls' });
  await expect.poll(rows, { timeout: 5000 }).toBe(PRS.length);
});

afterEach(() => {
  forgetState();
  window.fetch = realFetch;
  vi.unstubAllGlobals();
  resetForgeCapabilities();
  expect(unstubbed, 'requests with no stubbed answer').toEqual([]);
  unstubbed = [];
});

const rows = () => document.querySelectorAll('#pr-rows > .row').length;
const q = <T extends HTMLElement>(selector: string) =>
  document.querySelector(selector) as T;

// The names a filter offers, as written, read from the markup (a filter with
// one choice and no pick is hidden, #3496, but its choices are still there).
const choices = (key: 'repo' | 'author' | 'label') =>
  [
    ...document.querySelectorAll(
      key === 'label'
        ? '#shared-label-filter-panel .label-filter-option span'
        : `#shared-${key}-filter-panel .label-filter-option .pick-name`,
    ),
  ].map((n) => n.textContent?.trim());

const pill = (group: string, name: string) =>
  q<HTMLButtonElement>(
    `.filter-bar .quick-pills[data-group="${group}"] [data-pill="${name}"]`,
  );

test('offer everything the list has while no board filter is on', async () => {
  expect(choices('author')).toEqual(['alice', 'bob']);
  expect(choices('label')).toEqual(['bug', 'docs']);
});

test('the Failing CI pill leaves out what only passing pull requests have', async () => {
  await page.elementLocator(pill('ci', 'failing')).click();
  await expect.poll(rows).toBe(1);

  expect(choices('author')).toEqual(['alice']);
  expect(choices('label')).toEqual(['bug']);
  expect(choices('repo')).toEqual(['alrayyes/app']);
});

test('the Passing CI pill leaves out what its other states have', async () => {
  await page.elementLocator(pill('ci', 'passing')).click();
  await expect.poll(rows).toBe(1);

  expect(choices('author')).toEqual(['bob']);
  expect(choices('label')).toEqual(['docs']);
  expect(choices('repo')).toEqual(['alrayyes/lib']);
});

test('the Auto-merge filter leaves out what pull requests without it have', async () => {
  await page
    .elementLocator(q('.filter-bar > .am-group [data-am="on"]'))
    .click();
  await expect.poll(rows).toBe(1);

  expect(choices('author')).toEqual(['alice']);
  expect(choices('label')).toEqual(['bug']);
});

test('clearing the board filter offers everything again', async () => {
  await page.elementLocator(pill('ci', 'failing')).click();
  await expect.poll(rows).toBe(1);
  await page.elementLocator(pill('ci', 'all')).click();
  await expect.poll(rows).toBe(2);

  expect(choices('author')).toEqual(['alice', 'bob']);
});

// #8662: the choices beside Any and Anyone carry counts too, in the bar and in
// the phone sheet's copy, and they follow the other filters.
const counts = (group: string) =>
  [...document.querySelectorAll(`.${group} .filter-pill-count`)].map(
    (n) => n.textContent,
  );

test('the Auto-merge and From counts follow the other filters', async () => {
  // On, Off, then the sheet's On, Off.
  await expect.poll(() => counts('am-group')).toEqual(['1', '1', '1', '1']);
  expect(counts('from-group')).toEqual(['1', '1']);

  await page.elementLocator(pill('ci', 'failing')).click();

  await expect.poll(() => counts('am-group')).toEqual(['1', '0', '1', '0']);
  expect(counts('from-group')).toEqual(['0', '0']);
});
