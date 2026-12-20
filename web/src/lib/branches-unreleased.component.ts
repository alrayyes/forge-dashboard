import axe from 'axe-core';
import { afterEach, expect, test } from 'vitest';
import { page } from 'vitest/browser';
import { render } from 'vitest-browser-svelte';
import Branches from '../routes/(app)/+page.svelte';
import {
  resetDashboardRead,
  settleDashboardRead,
} from './dashboard-read.svelte.js';
import '../style.css';

// The "Unreleased" line under a row and its filter (#8046). What the line says
// is main-branches-unreleased.test.ts's; this is the row and the bar drawing it.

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
    latestRelease: {
      tag: 'v2.4.1',
      url: `https://example.com/${fullName}/releases/tag/v2.4.1`,
      publishedAt: new Date(Date.now() - 10 * 86_400_000).toISOString(),
    },
    staleSince: null,
    ...extra,
  };
}

const unreleased = {
  commits: 5,
  oldestCommittedAt: new Date(Date.now() - 9 * 86_400_000).toISOString(),
};

async function draw(branches: unknown[], width = 1280) {
  window.fetch = ((input: RequestInfo | URL) => {
    const at = String(input instanceof Request ? input.url : input);
    const body = at.includes('/api/v1/main-branches')
      ? { generatedAt: new Date().toISOString(), forges: [], branches }
      : null;
    return Promise.resolve(
      new Response(JSON.stringify(body ?? {}), { status: body ? 200 : 404 }),
    );
  }) as typeof fetch;
  await page.viewport(width, 900);
  await render(Branches);
  await expect.poll(() => rows().length).toBe(branches.length);
}

const rows = () => [
  ...document.querySelectorAll<HTMLElement>('[data-testid="main-branch-row"]'),
];
const lines = () => [
  ...document.querySelectorAll<HTMLElement>('.mb-unreleased'),
];
const words = (el: Element) =>
  (el.textContent ?? '').replace(/\s+/g, ' ').trim();
const pill = () => page.getByRole('button', { name: /Unreleased work/ });

afterEach(() => {
  window.fetch = realFetch;
  // A picked filter is saved, and every test file shares the origin.
  for (const cookie of document.cookie.split(';')) {
    const name = cookie.split('=')[0].trim();
    if (name) document.cookie = `${name}=; max-age=0; path=/`;
  }
  localStorage.clear();
  resetDashboardRead();
});

test('a row with unreleased work says so, and only that row', async () => {
  await draw([row('demo/widgets', { unreleased }), row('demo/quiet', {})]);

  expect(lines().map(words)).toHaveLength(1);
  expect(words(lines()[0])).toContain(
    'Unreleased 5 commits since v2.4.1, oldest 9 d ago',
  );
});

test('it links the open release pull request from the dashboard read', async () => {
  await draw([row('demo/widgets', { unreleased })]);

  // The layout owns this read in the app.
  settleDashboardRead({
    generatedAt: new Date().toISOString(),
    pullRequests: [
      {
        forge: 'foundry',
        repo: 'demo/widgets',
        number: 41,
        url: 'https://example.com/demo/widgets/pull/41',
        kind: 'release',
      },
    ],
  } as unknown as Parameters<typeof settleDashboardRead>[0]);

  await expect
    .element(page.getByRole('link', { name: 'release #41' }))
    .toHaveAttribute('href', 'https://example.com/demo/widgets/pull/41');
});

test('the line stays on one column of text at 390px with no axe findings', async () => {
  await draw([row('demo/widgets', { unreleased })], 390);

  expect(document.documentElement.scrollWidth).toBeLessThanOrEqual(390);
  expect((await axe.run(lines()[0])).violations).toEqual([]);
});

test('the filter is drawn and disabled when nothing is unreleased', async () => {
  await draw([row('demo/quiet', {})]);

  await expect.element(pill()).toBeDisabled();
});

// WCAG exempts a disabled control, but the count is still read: it says why.
test('the disabled count is not faded below its own colour', async () => {
  await draw([row('demo/quiet', {})]);

  const count = pill().element().querySelector('.filter-pill-count');
  expect(getComputedStyle(count as Element).opacity).toBe('1');
});

test('picking the filter keeps only the rows with unreleased work', async () => {
  await draw([row('demo/widgets', { unreleased }), row('demo/quiet', {})]);

  await pill().click();

  await expect.poll(() => rows().length).toBe(1);
});
