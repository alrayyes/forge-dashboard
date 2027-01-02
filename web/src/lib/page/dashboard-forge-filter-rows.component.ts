import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { page } from 'vitest/browser';
import { render } from 'vitest-browser-svelte';
import generated from '../../../../tests/generated/forge-capabilities.json';
import { resetForgeCapabilities } from '../data/forges';
import { teachShippedForges } from '../data/forges-fixture';
import Dashboard from './Dashboard.svelte';

// The forge pill narrows the list and the result count says how many of how
// many; a repo name is cut with a hover title only when it does not fit; a
// long title with several label chips wraps as a block at phone width. The
// real Dashboard is mounted over a stand-in answer from /api/v1/dashboard,
// with the app's styles. Moved from tests/dashboard.spec.ts (#5931).

const table = generated as { forges: Record<string, object> };

const realFetch = window.fetch;
let unstubbed: string[] = [];
let answer: unknown = {};

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });

function forgetState() {
  sessionStorage.clear();
  localStorage.clear();
  // The filters are kept in a cookie, so a pill chosen in one test would
  // still be on in the next.
  for (const cookie of document.cookie.split(';')) {
    const name = cookie.split('=')[0].trim();
    if (name) document.cookie = `${name}=; max-age=0; path=/`;
  }
}

beforeEach(() => {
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
    unstubbed.push(`${init?.method ?? 'GET'} ${path}`);
    return Promise.resolve(json({ error: 'not stubbed' }, 404));
  }) as typeof fetch;
});

afterEach(() => {
  forgetState();
  window.fetch = realFetch;
  vi.unstubAllGlobals();
  resetForgeCapabilities();
  expect(unstubbed, 'requests with no stubbed answer').toEqual([]);
  unstubbed = [];
});

const stamp = new Date().toISOString();

const GITHUB_PR = {
  forge: 'github',
  repo: 'alrayyes/forge-dashboard',
  number: 1,
  title: 'A GitHub PR',
  url: 'https://example.com/1',
  author: 'claude',
  ci: 'success',
  labels: [],
  createdAt: stamp,
  updatedAt: stamp,
};
const FORGEJO_PR = {
  ...GITHUB_PR,
  forge: 'forgejo',
  repo: 'homelab/vps-docker',
  number: 2,
  title: 'A Forgejo PR',
  url: 'https://example.com/2',
};

const issue = (over: object) => ({
  forge: 'github',
  repo: 'alrayyes/forge-dashboard',
  number: 233,
  title: 'An issue',
  url: 'https://example.com/233',
  author: 'claude',
  labels: [],
  createdAt: stamp,
  updatedAt: stamp,
  ...over,
});

function answerWith(pullRequests: object[], issues: object[]) {
  answer = {
    generatedAt: stamp,
    forges: ['github', 'forgejo'].map((forge) => ({
      forge,
      reachable: true,
      repoCount: 1,
      capabilities: { ...table.forges[forge] },
    })),
    repos: [],
    pullRequests,
    issues,
    openIssueCount: issues.length,
    readIntervalSeconds: 30,
  };
}

const prRows = () => document.querySelectorAll('#pr-rows > .row').length;
const rowsText = () => document.querySelector('#pr-rows')?.textContent ?? '';
const resultCount = () =>
  document.querySelector('#result-count')?.textContent?.trim();
const forgePill = (name: string) =>
  document.querySelector(
    `.quick-pills[data-group="forge"] [data-pill="${name}"]`,
  ) as HTMLButtonElement;

async function mountPulls() {
  answerWith([GITHUB_PR, FORGEJO_PR], []);
  await page.viewport(1280, 900);
  await render(Dashboard, { view: 'pulls' });
  await expect.poll(prRows, { timeout: 5000 }).toBe(2);
}

async function mountIssue(width: number, over: object) {
  answerWith([], [issue(over)]);
  await page.viewport(width, 844);
  await render(Dashboard, { view: 'issues' });
  await expect
    .poll(() => document.querySelectorAll('#issue-rows > .row').length, {
      timeout: 5000,
    })
    .toBe(1);
}

const repoName = () =>
  document.querySelector('#issue-rows .repo-name') as HTMLElement;

test('the forge filter narrows the list to one forge', async () => {
  await mountPulls();

  await page.elementLocator(forgePill('forgejo')).click();
  await expect.poll(prRows).toBe(1);
  expect(rowsText()).toContain('A Forgejo PR');
  await expect
    .element(document.querySelector('#pr-rows > .row') as HTMLElement)
    .toBeVisible();

  await page.elementLocator(forgePill('all')).click();
  await expect.poll(prRows).toBe(2);
});

test('the pull request count reflects the active filter, not just the raw total', async () => {
  await mountPulls();

  // Unfiltered: just the total.
  await expect
    .element(document.querySelector('#result-count') as HTMLElement)
    .toBeVisible();
  expect(resultCount()).toBe('2 pull requests');

  await page.elementLocator(forgePill('forgejo')).click();
  await expect.poll(prRows).toBe(1);
  // Filtered: the one line says how many of how many, not silently still "2".
  expect(resultCount()).toBe('1 of 2 pull requests');

  await page.elementLocator(forgePill('all')).click();
  await expect.poll(resultCount).toBe('2 pull requests');
});

test('a truncated repo name reveals its full text on hover, via a title attribute', async () => {
  const long = 'alrayyes/an-unusually-long-repository-name-that-gets-truncated';
  await mountIssue(1280, { repo: long });

  await expect.element(repoName()).toBeVisible();
  await expect.poll(() => repoName().getAttribute('title')).toBe(long);
});

// #470: the hover title above recovers a truncated name, but an ordinary
// owner/repo name shouldn't need that at all: the repo column's fixed
// desktop width has to actually fit one.
test('an ordinary owner/repo name is not truncated at desktop width', async () => {
  await mountIssue(1280, { repo: 'alrayyes/backup-git-repos', number: 212 });

  await expect.element(repoName()).toBeVisible();
  expect(repoName().scrollWidth - repoName().clientWidth).toBeLessThanOrEqual(
    0,
  );
  // Not cut, so no hover text repeating what is on screen (#1961).
  expect(repoName().hasAttribute('title')).toBe(false);
});

// A real bug seen live: with white-space:normal at phone width but the
// flex-row layout unchanged, long label chips (flex:none, so they never
// shrink) squeezed .title to a sliver, wrapping every word onto its own line.
// flex-basis:100% on .title forces a full-width line of its own.
test('a long title with several label chips wraps as a block instead of collapsing to single-word lines', async () => {
  await mountIssue(390, {
    title:
      'Wire Uptime Kuma down-alerts to auto-file Forgejo issues so an outage always leaves a ticket trail',
    labels: [
      { name: 'blocked/needs-you', color: 'd93f0b' },
      { name: 'kind/feature', color: 'a2eeef' },
      { name: 'topic/infrastructure', color: '5319e7' },
    ],
  });

  const titleCell = document.querySelector(
    '#issue-rows .title-cell',
  ) as HTMLElement;
  await expect.element(titleCell).toBeVisible();
  // The row is ~390px wide minus padding; a healthy title-cell spans nearly
  // all of it. The bug collapsed it to well under 100px.
  expect(titleCell.getBoundingClientRect().width).toBeGreaterThan(300);
  // The title itself keeps a line of its own, not a sliver beside the chips.
  const title = titleCell.querySelector('.title') as HTMLElement;
  expect(title.getBoundingClientRect().width).toBeGreaterThan(300);
  const root = document.documentElement;
  expect(root.scrollWidth).toBeLessThanOrEqual(root.clientWidth);
});

test.each(['pulls', 'issues'] as const)(
  'the forge pills on %s carry their marks, in the bar and the sheet',
  async (view) => {
    answerWith(
      [GITHUB_PR, FORGEJO_PR],
      [issue({}), issue({ forge: 'forgejo' })],
    );
    await page.viewport(1280, 900);
    await render(Dashboard, { view });
    for (const where of ['quick-pills', 'sheet-pills'])
      for (const forge of ['github', 'forgejo'])
        await expect
          .poll(() =>
            document
              .querySelector(
                `.${where}[data-group="forge"] [data-pill="${forge}"] svg.forge-mark`,
              )
              ?.getAttribute('data-mark'),
          )
          .toBe(forge);
  },
);
