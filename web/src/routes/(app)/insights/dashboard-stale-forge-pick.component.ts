import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { page } from 'vitest/browser';
import { render } from 'vitest-browser-svelte';
import {
  closedKindOf,
  compactClosed,
} from '#lib/data/closed-compact-fixture.js';
import {
  resetDashboardRead,
  settleDashboardRead,
} from '#lib/data/dashboard-read.svelte.js';
import { resetForgeCapabilities } from '#lib/data/forges.js';
import { teachShippedForges } from '#lib/data/forges-fixture.js';
import Dashboard from '#lib/page/Dashboard.svelte';
import generated from '../../../../../tests/generated/forge-capabilities.json';
import Insights from './+page.svelte';

// A saved forge pick the server does not report reads as All in the pills and
// chips, so it has to filter as All too, not hide every row with nothing to
// click. The real Dashboard and Insights page are mounted over a stand-in API.
// Moved whole from tests/filter-stale-forge-pick.spec.ts (#5931): the pages
// only read the dashboard and the saved filters.
// https://github.com/alrayyes/forge-dashboard/issues/4167
// https://github.com/alrayyes/forge-dashboard/issues/4171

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
    // biome-ignore lint/suspicious/noDocumentCookie: clearing test state
    if (name) document.cookie = `${name}=; max-age=0; path=/`;
  }
}

// The pick is saved in the cookie only: the stand-in server has no copy.
function savePick(shared: Record<string, string>) {
  const state = { shared, pr: {}, issue: {}, view: {} };
  // biome-ignore lint/suspicious/noDocumentCookie: seeding test state
  document.cookie = `forge-board-filters=${encodeURIComponent(JSON.stringify(state))}; path=/`;
}

const stamp = new Date().toISOString();

const forge = (id: 'github' | 'forgejo') => ({
  forge: id,
  reachable: true,
  repoCount: 1,
  capabilities: { ...table.forges[id] },
});

const pr = (number: number, id: string) => ({
  forge: id,
  repo: `lab/${id}`,
  number,
  title: `Pull request ${number} on ${id}`,
  url: `https://example.com/pull/${number}`,
  author: 'claude',
  draft: false,
  ci: 'success',
  labels: [],
  createdAt: stamp,
  updatedAt: stamp,
  mergeStatus: 'mergeable',
});

const answer = {
  generatedAt: stamp,
  forges: [forge('github'), forge('forgejo')],
  repos: [],
  pullRequests: [pr(1, 'github'), pr(2, 'forgejo')],
  issues: [],
  openIssueCount: 0,
  hiddenDrafts: 0,
  readIntervalSeconds: 30,
};

beforeEach(async () => {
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
  window.fetch = ((input: RequestInfo | URL, init?: RequestInit) => {
    const path = new URL(String(input), window.location.origin).pathname;
    if (path === '/api/v1/dashboard') return Promise.resolve(json(answer));
    if (path === '/api/v1/status')
      return Promise.resolve(json({ phase: 'ready', version: 'dev' }));
    if (path === '/api/v1/settings/filter-state')
      return Promise.resolve(json({}));
    // Insights reads what has closed; nothing has.
    if (closedKindOf(path)) return Promise.resolve(compactClosed(path, []));
    unstubbed.push(`${init?.method ?? 'GET'} ${path}`);
    return Promise.resolve(json({ error: 'not stubbed' }, 404));
  }) as typeof fetch;
  await page.viewport(1280, 900);
});

afterEach(() => {
  forgetState();
  window.fetch = realFetch;
  vi.unstubAllGlobals();
  resetDashboardRead();
  resetForgeCapabilities();
  history.replaceState(history.state, '', location.pathname + location.search);
  expect(unstubbed, 'requests with no stubbed answer').toEqual([]);
  unstubbed = [];
});

const titles = () =>
  [...document.querySelectorAll('#pr-rows > .row .title-text')].map((title) =>
    title.textContent?.replace(/^\s*#\d+\s+/, '').trim(),
  );

// Grouping reorders the rows, so compare them in a fixed order.
const sortedTitles = () =>
  titles().toSorted((a, b) => String(a).localeCompare(String(b)));

const both = ['Pull request 1 on github', 'Pull request 2 on forgejo'];
const forgejoOnly = ['Pull request 2 on forgejo'];

const pillChecked = (pill: string) =>
  document
    .querySelector(
      `.filter-bar .quick-pills[data-group="forge"] [data-pill="${pill}"]`,
    )
    ?.getAttribute('aria-checked');

const chips = () =>
  [...document.querySelectorAll('.filter-chip-label')].map((chip) =>
    chip.textContent?.replace(/\s+/g, ' ').trim(),
  );

const groupSelect = () =>
  document.querySelector<HTMLSelectElement>('#shared-group-select');
const forgeGroupOption = () =>
  groupSelect()?.querySelector<HTMLOptionElement>('option[value="forge"]');

// Mounts the pull requests page and waits for the rows the read answered.
async function open(shared: Record<string, string>, rows: string[]) {
  savePick(shared);
  await render(Dashboard, { view: 'pulls' });
  await expect.poll(() => sortedTitles(), { timeout: 5000 }).toEqual(rows);
}

test('a pick no forge reports hides no row, and the pills and chips agree', async () => {
  await open({ forge: 'gitea' }, both);

  await expect.poll(() => pillChecked('all')).toBe('true');
  expect(chips()).toEqual([]);
});

test('a pick for a reported forge still filters', async () => {
  await open({ forge: 'forgejo' }, forgejoOnly);

  await expect.poll(() => pillChecked('forgejo')).toBe('true');
  await expect.poll(chips).toEqual(['Forge Forgejo']);
});

test('a pick no forge reports keeps Group by forge offered and the saved grouping', async () => {
  await open({ forge: 'gitea', groupBy: 'forge' }, both);

  await expect.poll(() => groupSelect()?.value).toBe('forge');
  expect(forgeGroupOption()?.hidden).toBe(false);
  expect(forgeGroupOption()?.disabled).toBe(false);
});

test('a pick no forge reports keeps Clear filters disabled with no chip', async () => {
  await open({ forge: 'gitea' }, both);

  const clear = () =>
    document.querySelector<HTMLButtonElement>('#clear-filters-button');
  await expect.element(page.elementLocator(clear() as Element)).toBeVisible();
  expect(clear()?.disabled).toBe(true);
  expect(chips()).toEqual([]);
});

test('a pick a pill offers still hides Group by forge and resets the grouping', async () => {
  await open({ forge: 'forgejo', groupBy: 'forge' }, forgejoOnly);

  await expect.poll(() => groupSelect()?.value).toBe('');
  const option = forgeGroupOption();
  expect(option?.hidden || option?.disabled).toBe(true);

  // The saved grouping itself was reset, not only held back while one forge
  // shows: taking the pick off leaves the list flat.
  await page
    .elementLocator(
      document.querySelector(
        '.filter-bar .quick-pills[data-group="forge"] [data-pill="all"]',
      ) as Element,
    )
    .click();
  await expect.poll(() => sortedTitles()).toEqual(both);
  expect(groupSelect()?.value).toBe('');
});

test('Insights presses the All pill for a pick no forge reports', async () => {
  savePick({ forge: 'gitea' });
  history.replaceState(history.state, '', '#pull-requests');
  settleDashboardRead({ ...answer, firstRefreshDone: true } as never);
  await render(Insights);

  await expect
    .poll(() => document.querySelectorAll('#repo-pr-ranking .rank-row').length)
    .toBe(2);
  await expect
    .element(
      page
        .getByRole('radiogroup', { name: 'Forge', exact: true })
        .getByRole('radio', { name: 'All', exact: true }),
    )
    .toHaveAttribute('aria-checked', 'true');
});
