import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { page } from 'vitest/browser';
import { render } from 'vitest-browser-svelte';
import generated from '../../../../tests/generated/forge-capabilities.json';
import { resetForgeCapabilities } from '../data/forges';
import { teachShippedForges } from '../data/forges-fixture';
import Dashboard from './Dashboard.svelte';

// Grouping the board: off by default, by repo with a heading and count per repo
// (alphabetical), by forge with its display label, no empty headings once a
// filter leaves one repo, back to the flat list, and a forge pick resets a
// forge grouping. The real Dashboard is mounted over a stand-in answer from
// /api/v1/dashboard, with the app's styles. Moved from tests/dashboard.spec.ts,
// "grouping" (#5931).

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

const pr = (number: number, title: string, forge: string, repo: string) => ({
  forge,
  repo,
  number,
  title,
  url: `https://example.com/${number}`,
  author: 'claude',
  ci: 'success',
  labels: [],
  createdAt: stamp,
  updatedAt: stamp,
});

function answerWith(forges: string[], pullRequests: object[]) {
  answer = {
    generatedAt: stamp,
    forges: forges.map((forge) => ({
      forge,
      reachable: true,
      repoCount: 2,
      capabilities: { ...table.forges[forge] },
    })),
    repos: [],
    pullRequests,
    issues: [],
    openIssueCount: 0,
    readIntervalSeconds: 30,
  };
}

const rows = () => document.querySelectorAll('#pr-rows > .row').length;
const headings = () =>
  [
    ...document.querySelectorAll('#pr-rows > h3.group-heading'),
  ] as HTMLElement[];
const groupSelect = () =>
  document.querySelector('#shared-group-select') as HTMLSelectElement;
const titleBox = () =>
  document.querySelector(
    '.filter-bar .col-filter[data-col="title"]',
  ) as HTMLInputElement;
const forgePill = (name: string) =>
  document.querySelector(
    `.quick-pills[data-group="forge"] [data-pill="${name}"]`,
  ) as HTMLButtonElement;

async function mountRepos() {
  answerWith(
    ['github'],
    [
      pr(1, 'Wiki PR', 'github', 'alrayyes/wiki'),
      pr(2, 'Dashboard PR one', 'github', 'alrayyes/forge-dashboard'),
      pr(3, 'Dashboard PR two', 'github', 'alrayyes/forge-dashboard'),
    ],
  );
  await page.viewport(1280, 900);
  await render(Dashboard, { view: 'pulls' });
  await expect.poll(rows, { timeout: 5000 }).toBe(3);
}

async function mountForges() {
  answerWith(
    ['github', 'forgejo'],
    [
      pr(1, 'A GitHub PR', 'github', 'alrayyes/forge-dashboard'),
      pr(2, 'A Forgejo PR one', 'forgejo', 'homelab/vps-docker'),
      pr(3, 'A Forgejo PR two', 'forgejo', 'homelab/vps-docker'),
    ],
  );
  await page.viewport(1280, 900);
  await render(Dashboard, { view: 'pulls' });
  await expect.poll(rows, { timeout: 5000 }).toBe(3);
}

test('off by default: the flat list is unchanged', async () => {
  await mountRepos();
  expect(headings()).toHaveLength(0);
  await expect
    .element(document.querySelector('#pr-rows > .row') as HTMLElement)
    .toBeVisible();
});

test('group by repo clusters rows under a real heading per repo, alphabetically, with a count', async () => {
  await mountRepos();
  await page.elementLocator(groupSelect()).selectOptions('repo');

  await expect.poll(() => headings().length).toBe(2);
  const [first, second] = headings();
  await expect.element(first).toBeVisible();
  await expect.element(second).toBeVisible();
  expect(first.textContent).toContain('alrayyes/forge-dashboard');
  expect(first.textContent).toContain('2');
  expect(second.textContent).toContain('alrayyes/wiki');
  expect(second.textContent).toContain('1');
  // Still all three rows, just clustered rather than removed.
  expect(rows()).toBe(3);
});

test('a filter combined with grouping only clusters the repos that still have matches, with no empty headings', async () => {
  await mountRepos();
  await page.elementLocator(groupSelect()).selectOptions('repo');
  await expect.poll(() => headings().length).toBe(2);

  await page.elementLocator(titleBox()).fill('Dashboard');

  // Two rows from one repo: grouping would make one heading, so the list is
  // flat and the option is disabled (#6171).
  await expect.poll(rows).toBe(2);
  expect(headings()).toHaveLength(0);
  await expect.element(groupSelect()).toBeVisible();
  expect(
    (groupSelect() as HTMLSelectElement).querySelector<HTMLOptionElement>(
      'option[value="repo"]',
    )?.disabled,
  ).toBe(true);
});

test('switching back to no grouping returns to the flat list', async () => {
  await mountRepos();
  await page.elementLocator(groupSelect()).selectOptions('repo');
  await expect.poll(() => headings().length).toBe(2);

  await page.elementLocator(groupSelect()).selectOptions('');
  await expect.poll(() => headings().length).toBe(0);
  expect(rows()).toBe(3);
});

test('group by forge clusters rows under a real heading per forge, using the display label, alphabetically, with a count', async () => {
  await mountForges();
  await page.elementLocator(groupSelect()).selectOptions('forge');

  await expect.poll(() => headings().length).toBe(2);
  const [first, second] = headings();
  await expect.element(first).toBeVisible();
  await expect.element(second).toBeVisible();
  // Alphabetical by display label: "Forgejo" before "GitHub".
  expect(first.textContent).toContain('Forgejo');
  expect(first.textContent).toContain('2');
  expect(second.textContent).toContain('GitHub');
  expect(second.textContent).toContain('1');
  expect(rows()).toBe(3);
});

// Every visible row already shares one forge once the forge filter narrows to
// it, so a single cluster would tell the user nothing a flat list didn't
// already (#112).
test('picking a forge while grouped by forge resets grouping to none, instead of clustering into one no-op heading', async () => {
  await mountForges();
  await page.elementLocator(groupSelect()).selectOptions('forge');
  await expect.poll(() => headings().length).toBe(2);

  await page.elementLocator(forgePill('github')).click();

  await expect.poll(() => headings().length).toBe(0);
  expect(rows()).toBe(1);
  expect(groupSelect().value).toBe('');
  expect(document.querySelector('#pr-rows > .row')?.textContent).toContain(
    'A GitHub PR',
  );
});
