import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { page } from 'vitest/browser';
import { render } from 'vitest-browser-svelte';
import generated from '../../../../tests/generated/forge-capabilities.json';
import { resetForgeCapabilities } from '../data/forges';
import { teachShippedForges } from '../data/forges-fixture';
import Dashboard from './Dashboard.svelte';

// The Forge pills list the forges the server reports, not a github and forgejo
// pair written into the page, so a third forge gets its own pill with its own
// label, and filters to its own rows. The real Dashboard is mounted over a
// stand-in answer from /api/v1/dashboard. Moved whole from
// tests/filter-forge-pills.spec.ts (#5931): the page only reads the dashboard
// and reads and writes the saved filters.
// https://github.com/alrayyes/forge-dashboard/issues/3978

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

const forge = (id: string, capabilities: object) => ({
  forge: id,
  reachable: true,
  repoCount: 1,
  capabilities,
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
  // Stated, so the stand-in needs no allowed-actions row for a forge the
  // table has never heard of.
  allowedActions: [],
  status: null,
  kind: 'regular',
});

const answer = {
  generatedAt: stamp,
  forges: [
    forge('github', { ...table.forges.github }),
    forge('forgejo', { ...table.forges.forgejo }),
    forge('gitea', { ...table.forges.github, label: 'Gitea' }),
  ],
  repos: [],
  pullRequests: [pr(1, 'github'), pr(2, 'forgejo'), pr(3, 'gitea')],
  issues: [],
  openIssueCount: 0,
  hiddenDrafts: 0,
  readIntervalSeconds: 30,
};

// What the page last sent the server of the person's filters.
let saved: unknown = {};

beforeEach(async () => {
  forgetState();
  saved = {};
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
    if (path === '/api/v1/settings/filter-state') {
      // The server's copy is recorded and never given back, so a saved pick
      // can only come back from the cookie.
      if (init?.method === 'PUT') saved = JSON.parse(String(init.body));
      return Promise.resolve(json({}));
    }
    unstubbed.push(`${init?.method ?? 'GET'} ${path}`);
    return Promise.resolve(json({ error: 'not stubbed' }, 404));
  }) as typeof fetch;
  await page.viewport(1280, 900);
});

afterEach(() => {
  forgetState();
  window.fetch = realFetch;
  vi.unstubAllGlobals();
  resetForgeCapabilities();
  expect(unstubbed, 'requests with no stubbed answer').toEqual([]);
  unstubbed = [];
});

const titles = () =>
  [...document.querySelectorAll('#pr-rows > .row .title-text')].map((title) =>
    title.textContent?.replace(/^\s*#\d+\s+/, '').trim(),
  );

const pills = () => [
  ...document.querySelectorAll<HTMLButtonElement>(
    '.filter-bar .quick-pills[data-group="forge"] .quick-pill',
  ),
];

const pillTexts = () =>
  pills().map((pill) => pill.textContent?.replace(/\s+/g, ' ').trim());

const giteaPill = () =>
  document.querySelector<HTMLButtonElement>(
    '.filter-bar .quick-pills[data-group="forge"] [data-pill="gitea"]',
  );

async function mount() {
  const screen = await render(Dashboard, { view: 'pulls' });
  await expect.poll(() => giteaPill(), { timeout: 5000 }).not.toBeNull();
  return screen;
}

async function pickGitea() {
  await page.elementLocator(giteaPill() as HTMLButtonElement).click();
  await expect.poll(titles).toEqual(['Pull request 3 on gitea']);
}

test('gitea is listed after the shipped forges, labelled, and filters its rows', async () => {
  await mount();
  await expect.poll(() => titles().length).toBe(3);

  await expect
    .poll(pillTexts)
    .toEqual([
      'All',
      expect.stringMatching(/^GitHub \d+$/),
      expect.stringMatching(/^Forgejo \d+$/),
      expect.stringMatching(/^Gitea \d+$/),
    ]);

  await pickGitea();
  expect(giteaPill()?.getAttribute('aria-checked')).toBe('true');
});

test('a saved gitea pick is pressed again after a reload, with its chip', async () => {
  const first = await mount();
  await pickGitea();
  await expect.poll(() => JSON.stringify(saved)).toContain('gitea');
  first.unmount();
  // A new page: it knows only the shipped forges, so gitea's pill is drawn
  // after mount and has to pick up the saved state when it arrives.
  sessionStorage.clear();
  resetForgeCapabilities();
  teachShippedForges();

  await mount();

  await expect
    .poll(() => giteaPill()?.getAttribute('aria-checked'))
    .toBe('true');
  await expect
    .poll(() =>
      document
        .querySelector('.filter-chip-label')
        ?.textContent?.replace(/\s+/g, ' ')
        .trim(),
    )
    .toBe('Forge Gitea');
  await expect.poll(titles).toEqual(['Pull request 3 on gitea']);
});
