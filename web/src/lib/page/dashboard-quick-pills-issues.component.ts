import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { page } from 'vitest/browser';
import { render } from 'vitest-browser-svelte';
import generated from '../../../../tests/generated/forge-capabilities.json';
import { resetForgeCapabilities } from '../data/forges';
import { teachShippedForges } from '../data/forges-fixture';
import Dashboard from './Dashboard.svelte';

// The quick filter pills on the issues page: the pull-request-only pill is not
// there and a pick held from the pull request page filters nothing (#827), and
// a forge with no issue is disabled (#6171). Moved from tests/dashboard.spec.ts,
// "quick filters leave the issues page alone, and disable a forge with no
// issue" (#5931). The held pick is seeded into the cookie the pull request page
// writes, so no second page is needed.

const table = generated as { forges: Record<string, object> };

const realFetch = window.fetch;
let unstubbed: string[] = [];

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });

function clearState() {
  for (const cookie of document.cookie.split(';')) {
    const name = cookie.split('=')[0].trim();
    // biome-ignore lint/suspicious/noDocumentCookie: clearing test state
    if (name) document.cookie = `${name}=; max-age=0; path=/`;
  }
  localStorage.clear();
  sessionStorage.clear();
}

const stamp = new Date().toISOString();

const answer = {
  generatedAt: stamp,
  forges: ['github', 'forgejo'].map((forge) => ({
    forge,
    reachable: true,
    repoCount: 2,
    capabilities: { ...table.forges[forge] },
  })),
  repos: [],
  // A Forgejo pull request is there, so only the issues decide the forge pills.
  pullRequests: [
    {
      forge: 'forgejo',
      repo: 'ryan/infra',
      number: 7,
      title: 'Forgejo PR',
      url: 'https://example.com/7',
      author: 'ryan',
      draft: false,
      ci: 'failure',
      mergeStatus: 'mergeable',
      labels: [],
      createdAt: stamp,
      updatedAt: stamp,
      readyToMerge: false,
      needsReview: false,
    },
  ],
  issues: [
    {
      forge: 'github',
      repo: 'alrayyes/app',
      number: 110,
      title: 'An issue',
      url: 'https://example.com/10',
      author: 'ryan',
      labels: [],
      createdAt: stamp,
      updatedAt: stamp,
    },
  ],
  openIssueCount: 1,
  readIntervalSeconds: 30,
};

beforeEach(async () => {
  clearState();
  teachShippedForges();
  // The pull request page's pick, held in the cookie the filters keep.
  // biome-ignore lint/suspicious/noDocumentCookie: seeding the held pick
  document.cookie = `forge-board-filters=${encodeURIComponent(
    JSON.stringify({ shared: {}, pr: { ci: 'failing' }, issue: {}, view: {} }),
  )}; path=/`;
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
  await page.viewport(1280, 900);
  await render(Dashboard, { view: 'issues' });
  await expect
    .poll(() => document.querySelectorAll('#issue-rows > .row').length, {
      timeout: 5000,
    })
    .toBe(1);
});

afterEach(() => {
  clearState();
  window.fetch = realFetch;
  vi.unstubAllGlobals();
  resetForgeCapabilities();
  expect(unstubbed, 'requests with no stubbed answer').toEqual([]);
  unstubbed = [];
});

const bar = () =>
  page.elementLocator(document.querySelector('.filter-bar') as Element);
const pill = (group: string, id: string) =>
  document.querySelector(
    `.filter-bar .quick-pills[data-group="${group}"] [data-pill="${id}"]`,
  ) as HTMLButtonElement;

test('the pull-request-only pill is not drawn, and the held pick filters nothing', async () => {
  expect(document.querySelectorAll('[data-pill="failing"]')).toHaveLength(0);
  await expect
    .element(bar().getByRole('button', { name: /^Failing/ }))
    .not.toBeInTheDocument();
  // The one issue is listed although the pull request page held Failing.
  expect(document.querySelectorAll('#issue-rows > .row')).toHaveLength(1);
  const row = document.querySelector('#issue-rows > .row') as Element;
  expect(row.textContent).toContain('An issue');
  await expect.element(page.elementLocator(row)).toBeVisible();
});

test('a forge with no issue is disabled, the others are not', async () => {
  // The one issue is on GitHub, so Forgejo matches nothing.
  // GitHub is the one forge left, so it stands where All was (#8585).
  await expect.element(pill('forge', 'all')).not.toBeVisible();
  await expect.element(pill('forge', 'github')).toBeVisible();
  await expect.element(pill('forge', 'github')).toBeEnabled();
  await expect
    .element(pill('forge', 'github'))
    .toHaveAttribute('aria-checked', 'true');
  await expect.element(pill('forge', 'forgejo')).toBeVisible();
  await expect.element(pill('forge', 'forgejo')).toBeDisabled();
});
