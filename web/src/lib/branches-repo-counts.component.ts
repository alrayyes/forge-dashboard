import axe from 'axe-core';
import { afterEach, expect, test } from 'vitest';
import { page } from 'vitest/browser';
import { render } from 'vitest-browser-svelte';
import Branches from '../routes/(app)/+page.svelte';
import { resetDashboardRead } from './dashboard-read.svelte.js';
import '../style.css';

// The star and fork counts at the end of a Main branches row's last line
// (the numbers themselves are main-branches-repo-counts.test.ts's).

const realFetch = window.fetch;

function row(fullName: string, extra: Record<string, unknown>) {
  return {
    forge: 'foundry',
    fullName,
    url: `https://example.com/${fullName}`,
    branch: 'main',
    status: 'passed',
    commit: {
      sha: 'd98f3c2',
      subject: 'fix: a change',
      author: 'demo-owner',
      committedAt: new Date(Date.now() - 3_600_000).toISOString(),
    },
    failingJobs: [],
    finishedAt: new Date(Date.now() - 1_800_000).toISOString(),
    durationSeconds: 120,
    runUrl: `https://example.com/${fullName}/actions/runs/1`,
    checks: {},
    latestRelease: null,
    staleSince: null,
    ...extra,
  };
}

const BRANCHES = [
  row('demo/widgets', { visibility: 'public', stars: 1200, forks: 86 }),
  row('demo/secret', { visibility: 'private', stars: 4 }),
  row('demo/quiet', {
    visibility: 'public',
    stars: 3,
    status: 'none',
    commit: null,
    finishedAt: null,
    durationSeconds: null,
  }),
];

async function draw(width: number) {
  window.fetch = ((input: RequestInfo | URL) => {
    const at = String(input instanceof Request ? input.url : input);
    return Promise.resolve(
      at.includes('/api/v1/main-branches')
        ? new Response(
            JSON.stringify({
              generatedAt: new Date().toISOString(),
              forges: [],
              branches: BRANCHES,
            }),
            { status: 200 },
          )
        : new Response('{}', { status: 404 }),
    );
  }) as typeof fetch;
  await page.viewport(width, 900);
  await render(Branches);
  await expect.poll(() => rows().length).toBe(BRANCHES.length);
}

const rows = () => [
  ...document.querySelectorAll<HTMLElement>('[data-testid="main-branch-row"]'),
];
const rowOf = (name: string) =>
  rows().find((r) => r.textContent?.includes(name)) as HTMLElement;
const countsOf = (name: string) =>
  rowOf(name).querySelector<HTMLElement>('.mb-counts');

afterEach(() => {
  window.fetch = realFetch;
  resetDashboardRead();
  localStorage.clear();
});

test('the counts end the last line, read out in words', async () => {
  await draw(1280);

  const counts = countsOf('demo/widgets') as HTMLElement;
  expect(counts.parentElement?.lastElementChild).toBe(counts);
  expect(counts.parentElement?.className).toContain('mb-when');
  expect(counts.innerText).toContain('1.2k');
  expect(counts.innerText).toContain('86');
  expect(counts.textContent).toContain('1200 stars');
  expect(counts.textContent).toContain('86 forks');
});

test('a row with no pipeline ends its note with them', async () => {
  await draw(1280);

  const counts = countsOf('demo/quiet') as HTMLElement;
  expect(counts.parentElement?.className).toContain('mb-none');
  // Text stands before them, so they keep their distance from it.
  expect(getComputedStyle(counts).marginLeft).toBe('12px');
});

test('a private repository draws none', async () => {
  await draw(1280);

  expect(countsOf('demo/secret')).toBeNull();
});

test('a phone leaves them out', async () => {
  await draw(390);

  expect(
    getComputedStyle(countsOf('demo/widgets') as HTMLElement).display,
  ).toBe('none');
});

test('the rows with counts pass axe', async () => {
  await draw(768);

  const results = await axe.run(document.querySelector('.mb-list') ?? document);
  expect(results.violations).toEqual([]);
});
