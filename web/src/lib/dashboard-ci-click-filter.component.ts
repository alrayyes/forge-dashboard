import axe from 'axe-core';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { page } from 'vitest/browser';
import { render } from 'vitest-browser-svelte';
import generated from '../../../tests/generated/forge-capabilities.json';
import Dashboard from './Dashboard.svelte';
import { resetForgeCapabilities } from './forges';
import { teachShippedForges } from './forges-fixture';

// Clicking the Failing CI pill narrows the pull requests to failing ones and
// All clears it; a click on a row's repo, under the stretched title overlay,
// still opens its dialog. The real Dashboard is mounted over a stand-in
// answer from /api/v1/dashboard, with the app's styles. Moved from
// tests/dashboard.spec.ts, "CI status click-to-filter" (#5931).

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
    if (path === '/api/v1/pull-requests/details')
      return Promise.resolve(json({}));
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

const stamp = new Date().toISOString();

const PASSING = {
  forge: 'github',
  repo: 'alrayyes/forge-dashboard',
  number: 1,
  title: 'A passing PR',
  url: 'https://example.com/1',
  author: 'claude',
  labels: [],
  createdAt: stamp,
  updatedAt: stamp,
  ci: 'success',
};
const FAILING = {
  ...PASSING,
  number: 2,
  title: 'A failing PR',
  url: 'https://example.com/2',
  ci: 'failure',
};

async function mountPulls() {
  answer = {
    generatedAt: stamp,
    forges: [
      {
        forge: 'github',
        reachable: true,
        repoCount: 1,
        capabilities: { ...table.forges.github },
      },
    ],
    repos: [],
    pullRequests: [PASSING, FAILING],
    issues: [],
    openIssueCount: 0,
    readIntervalSeconds: 30,
  };
  await page.viewport(1280, 900);
  await render(Dashboard, { view: 'pulls' });
  // The first read has landed once the board draws what it answered.
  await expect.poll(prRows, { timeout: 5000 }).toBe(2);
}

const prRows = () => document.querySelectorAll('#pr-rows > .row').length;
const pill = (group: string, name: string) =>
  document.querySelector(
    `.quick-pills[data-group="${group}"] [data-pill="${name}"]`,
  ) as HTMLElement;

// The "CI failing" tile that used to do this is gone (#1325): the Failing
// CI pill filters the same way, and All clears it.
test('clicking the Failing CI pill filters to failing pull requests, and All clears the filter', async () => {
  await mountPulls();
  const failing = pill('ci', 'failing');

  await page.elementLocator(failing).click();
  await expect.poll(prRows).toBe(1);
  await expect
    .poll(() => document.querySelector('#pr-rows > .row')?.textContent)
    .toContain('A failing PR');
  await expect.element(failing).toHaveAttribute('aria-pressed', 'true');

  await page.elementLocator(pill('ci', 'all')).click();
  await expect.poll(prRows).toBe(2);
  await expect.element(failing).toHaveAttribute('aria-pressed', 'false');
});

test('clicking anywhere else in a row opens its dialog, same as before the row stopped being one big <a>', async () => {
  await mountPulls();
  const passing = [...document.querySelectorAll('#pr-rows .row')].find((row) =>
    row.textContent?.includes('A passing PR'),
  ) as HTMLElement;

  // force: the stretched overlay covering .repo (.title::after in
  // style.css) is the point of the pattern, and the actionability check
  // refuses a plain click on an element another one intercepts. A real
  // click hits the overlay the same way.
  await page
    .elementLocator(passing.querySelector('.repo') as HTMLElement)
    .click({ force: true });

  await expect
    .element(page.getByRole('dialog', { name: /^Pull request details/ }))
    .toBeVisible();
});
