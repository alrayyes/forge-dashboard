import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { page } from 'vitest/browser';
import { render } from 'vitest-browser-svelte';
import generated from '../../../../tests/generated/forge-capabilities.json';
import { resetForgeCapabilities } from '../data/forges';
import { teachShippedForges } from '../data/forges-fixture';
import Dashboard from './Dashboard.svelte';

// The repo and author filters are groups of checkboxes behind a button, and
// the title filter is a free-text box with suggestions from what is on
// screen. The real Dashboard is mounted over a stand-in answer from
// /api/v1/dashboard, with the app's styles. Moved from tests/dashboard.spec.ts,
// "repo and author filters are selects, title is autocomplete" (#5931).

const table = generated as { forges: Record<string, object> };

const realFetch = window.fetch;
let unstubbed: string[] = [];
let answer: unknown = {};

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });

// The filters are kept in a cookie that the next test file would read too.
function clearCookies() {
  for (const cookie of document.cookie.split(';')) {
    const name = cookie.split('=')[0].trim();
    if (name) document.cookie = `${name}=; max-age=0; path=/`;
  }
}

beforeEach(() => {
  // The page keeps its last answer in the tab and draws it before the first
  // read, so a test starts with none.
  sessionStorage.clear();
  localStorage.clear();
  // The filters are kept in a cookie, so a pill chosen in one test would
  // still be on in the next.
  clearCookies();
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
  clearCookies();
  localStorage.clear();
  window.fetch = realFetch;
  vi.unstubAllGlobals();
  sessionStorage.clear();
  resetForgeCapabilities();
  expect(unstubbed, 'requests with no stubbed answer').toEqual([]);
  unstubbed = [];
});

const stamp = new Date().toISOString();

const pr = (number: number, title: string, repo: string, author: string) => ({
  forge: 'github',
  repo,
  number,
  title,
  url: `https://example.com/${number}`,
  author,
  ci: 'success',
  labels: [],
  createdAt: stamp,
  updatedAt: stamp,
});

beforeEach(async () => {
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
    pullRequests: [
      pr(1, 'One', 'alrayyes/forge-dashboard', 'claude'),
      pr(2, 'Two', 'alrayyes/wiki', 'ryan'),
    ],
    issues: [],
    openIssueCount: 0,
    readIntervalSeconds: 30,
  };
  await page.viewport(1280, 900);
  await render(Dashboard, { view: 'pulls' });
  await expect.poll(prRows, { timeout: 5000 }).toBe(2);
});

const prRows = () => document.querySelectorAll('#pr-rows > .row').length;
const rowsText = () => document.querySelector('#pr-rows')?.textContent ?? '';
const q = <T extends HTMLElement>(selector: string) =>
  document.querySelector(selector) as T;

// Leaves exactly this value ticked, opening the panel the way a person does.
async function pickOnly(key: 'repo' | 'author', value: string) {
  const button = q<HTMLButtonElement>(`#shared-${key}-filter-button`);
  await page.elementLocator(button).click();
  await page
    .elementLocator(q(`#shared-${key}-filter-panel input[value="${value}"]`))
    .click();
  await page.elementLocator(button).click();
}

test('the repo select lists repos actually on screen, and picking one filters to it', async () => {
  // Only one forge represented here, so options stay flat, with no group
  // heading, but the value is still forge-qualified (#112).
  const options = document.querySelectorAll('#shared-repo-filter-panel input');
  expect(options).toHaveLength(2);
  expect(
    document.querySelectorAll('#shared-repo-filter-panel .pick-group-heading'),
  ).toHaveLength(0);
  expect([...options].map((o) => (o as HTMLInputElement).value)).toContain(
    'github:alrayyes/wiki',
  );
  expect(
    [
      ...document.querySelectorAll(
        '#shared-repo-filter-panel .label-filter-option .pick-name',
      ),
    ].map((n) => n.textContent),
  ).toContain('alrayyes/wiki');

  await expect.element(q('#shared-repo-filter-button')).toBeVisible();
  await pickOnly('repo', 'github:alrayyes/wiki');
  await expect.poll(prRows).toBe(1);
  expect(rowsText()).toContain('Two');

  await page.elementLocator(q('#shared-repo-filter-button')).click();
  await page
    .elementLocator(q('#shared-repo-filter-panel .label-filter-clear'))
    .click();
  await expect.poll(prRows).toBe(2);
});

test('the author select lists authors actually on screen, and picking one filters to it', async () => {
  // "All authors" plus the two.
  expect(
    document.querySelectorAll(
      '#shared-author-filter-panel .label-filter-option',
    ),
  ).toHaveLength(2);

  await pickOnly('author', 'github:ryan');
  await expect.poll(prRows).toBe(1);
  expect(rowsText()).toContain('Two');
});

test('the title filter offers suggestions from what is on screen, but still accepts free text', async () => {
  expect(
    document.querySelectorAll('#shared-title-options option'),
  ).toHaveLength(2);
  expect(
    document.querySelectorAll('#shared-title-options option[value="Two"]'),
  ).toHaveLength(1);

  // Free text still works: the datalist only adds suggestions, it doesn't
  // restrict what can be typed.
  await page
    .elementLocator(q('.filter-bar .col-filter[data-col="title"]'))
    .fill('wo');
  await expect.poll(prRows).toBe(1);
  expect(rowsText()).toContain('Two');
});
