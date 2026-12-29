import { afterEach, beforeEach, expect, test } from 'vitest';
import { page } from 'vitest/browser';
import { render } from 'vitest-browser-svelte';
import generated from '../../../tests/generated/forge-capabilities.json';
import Branches from '../routes/(app)/+page.svelte';
import {
  resetDashboardRead,
  settleDashboardRead,
} from './dashboard-read.svelte.js';

// The Branches page's third tab: offered only where a forge records
// deployments, picked by the address, with its filters saved.

const realFetch = window.fetch;

const health = (forge: 'github' | 'forgejo') => ({
  forge,
  reachable: true,
  repoCount: 1,
  capabilities: generated.forges[forge],
});

const deployed = (name: string, state: string) => ({
  name,
  behind: 0,
  live: {
    sha: 'd98f3c2',
    fullSha: 'd98f3c2000000000000000000000000000000000',
    at: new Date().toISOString(),
  },
  finished: {
    sha: 'd98f3c2',
    fullSha: 'd98f3c2000000000000000000000000000000000',
    at: new Date().toISOString(),
    state,
  },
});

const branches = (forges: ('github' | 'forgejo')[]) => ({
  generatedAt: new Date().toISOString(),
  forges: forges.map(health),
  counts: { failed: 0, running: 0, none: 0, passed: 1, total: 1 },
  branches: [
    {
      forge: forges[0],
      fullName: 'acme/shop',
      url: 'https://example.test/shop',
      branch: 'main',
      status: 'passed',
      staleSince: null,
      commit: null,
      runUrl: null,
      environments:
        forges[0] === 'github'
          ? {
              total: 2,
              historyComplete: true,
              items: [
                deployed('production', 'success'),
                deployed('staging', 'failed'),
              ],
            }
          : undefined,
    },
  ],
});

function read(forges: ('github' | 'forgejo')[]) {
  settleDashboardRead({
    generatedAt: new Date().toISOString(),
    forges: forges.map(health),
    repos: [],
    pullRequests: [],
    issues: [],
    firstRefreshDone: true,
    mainBranches: branches(forges),
  } as never);
}

beforeEach(async () => {
  window.fetch = (() =>
    new Promise<Response>(() => {})) as unknown as typeof fetch;
  await page.viewport(1280, 900);
});

afterEach(() => {
  window.fetch = realFetch;
  resetDashboardRead();
  history.replaceState(history.state, '', location.pathname + location.search);
  for (const cookie of document.cookie.split(';')) {
    const name = cookie.split('=')[0].trim();
    // biome-ignore lint/suspicious/noDocumentCookie: clearing test state
    if (name) document.cookie = `${name}=; max-age=0; path=/`;
  }
  localStorage.clear();
});

const tabs = () =>
  [...document.querySelectorAll('[role="tab"]')].map((t) =>
    t.textContent?.trim(),
  );
const rows = () =>
  [...document.querySelectorAll('li.mb-row .mb-subject')].map((s) =>
    s.textContent?.trim(),
  );

test('a forge that records deployments gets the third tab', async () => {
  read(['github']);
  await render(Branches);

  await expect
    .poll(tabs)
    .toEqual(['Branches', 'Scheduled runs', 'Deployments']);
  await page.getByRole('tab', { name: 'Deployments' }).click();

  await expect.poll(rows).toEqual(['staging', 'production']);
  expect(location.hash).toBe('#deployments');
  await expect.poll(() => document.title).toBe('Deployments — Forge Board');
});

test('on a phone the repository name has a line of its own', async () => {
  await page.viewport(390, 800);
  read(['github']);
  history.replaceState(history.state, '', '#deployments');
  await render(Branches);
  await expect.poll(() => rows().length).toBe(2);

  const row = document.querySelector('li.mb-row') as HTMLElement;
  const width = (part: string) =>
    (row.querySelector(part) as HTMLElement).getBoundingClientRect().width;

  expect(width('.mb-top')).toBeGreaterThan(width('.mb-commit') * 0.9);
});

test('a forge that records none does not', async () => {
  read(['forgejo']);
  history.replaceState(history.state, '', '#deployments');
  await render(Branches);

  await expect.poll(tabs).toEqual(['Branches', 'Scheduled runs']);
  expect(
    document.querySelector('[role="tab"][aria-selected="true"]')?.textContent,
  ).toContain('Branches');
});

test('labels the selects under Narrow to', async () => {
  read(['github']);
  history.replaceState(history.state, '', '#deployments');
  await render(Branches);
  await expect.poll(() => rows().length).toBe(2);

  await expect.element(page.getByText('Narrow to')).toBeVisible();
});

test('the Deployments filters are saved', async () => {
  read(['github']);
  history.replaceState(history.state, '', '#deployments');
  const first = await render(Branches);
  await expect.poll(() => rows().length).toBe(2);
  await page.getByRole('radio', { name: 'Failed 1' }).click();
  await expect.poll(rows).toEqual(['staging']);
  await first.unmount();

  await render(Branches);

  await expect.poll(rows).toEqual(['staging']);
  expect(document.cookie).toContain('deploymentStatus');
});
