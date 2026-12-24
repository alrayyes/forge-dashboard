import axe from 'axe-core';
import { afterEach, expect, test } from 'vitest';
import { page } from 'vitest/browser';
import { render } from 'vitest-browser-svelte';
import '../style.css';
import Branches from '../routes/(app)/+page.svelte';
import { resetDashboardRead } from './dashboard-read.svelte.js';

// The Package group of the Branches filter bar (#8484). What matches and what
// is counted is main-branches-package-filter.test.ts's; this is the group.

const realFetch = window.fetch;

const row = (name: string) => ({
  forge: 'foundry',
  fullName: `demo/${name}`,
  url: `https://example.test/demo/${name}`,
  branch: 'main',
  status: 'passed',
  commit: {
    sha: 'd98f3c2',
    subject: 'fix: a change',
    author: 'demo-owner',
    committedAt: new Date(Date.now() - 3_600_000).toISOString(),
  },
  failingJobs: [],
  finishedAt: new Date().toISOString(),
  durationSeconds: 60,
  runUrl: `https://example.test/demo/${name}/actions/runs/1`,
  latestRelease: {
    tag: 'v1.0.0',
    url: `https://example.test/demo/${name}/releases/tag/v1.0.0`,
    publishedAt: new Date().toISOString(),
  },
  staleSince: null,
});

const pkg = (name: string, type: string) => ({
  forge: 'foundry',
  fullName: `demo/${name}`,
  type,
  name,
  version: '1.0.0',
  url: '',
  at: new Date().toISOString(),
});

const rows = () =>
  document.querySelectorAll('[data-testid="main-branch-row"]').length;
const pills = () =>
  [
    ...document.querySelectorAll<HTMLElement>(
      '[aria-labelledby="mb-package-label"] .filter-pill',
    ),
  ].map((pill) => pill.textContent?.replace(/\s+/g, ' ').trim());
const pill = (name: string) =>
  page
    .getByRole('radiogroup', { name: 'Package' })
    .getByRole('radio', { name });

async function draw(width = 1280) {
  window.fetch = ((input: RequestInfo | URL) => {
    const at = String(input instanceof Request ? input.url : input);
    const body = at.includes('/api/v1/main-branches')
      ? {
          generatedAt: new Date().toISOString(),
          forges: [],
          branches: [row('widgets'), row('service'), row('quiet')],
        }
      : at.includes('/api/v1/packages')
        ? {
            packages: [pkg('widgets', 'npm'), pkg('service', 'container')],
          }
        : null;
    return Promise.resolve(
      new Response(JSON.stringify(body ?? {}), { status: body ? 200 : 404 }),
    );
  }) as typeof fetch;
  await page.viewport(width, 900);
  await render(Branches);
  await expect.poll(rows).toBe(3);
  await expect.poll(() => pills().length).toBe(4);
}

afterEach(() => {
  window.fetch = realFetch;
  for (const cookie of document.cookie.split(';')) {
    const name = cookie.split('=')[0].trim();
    // biome-ignore lint/suspicious/noDocumentCookie: clearing test state
    if (name) document.cookie = `${name}=; max-age=0; path=/`;
  }
  localStorage.clear();
  resetDashboardRead();
});

test('the group offers Any, each type the rows carry and None, with counts', async () => {
  await draw();

  expect(pills()).toEqual(['Any', 'container 1', 'npm 1', 'None 1']);
  expect(
    (await axe.run(document.querySelector('.mb-bar') as Element)).violations,
  ).toEqual([]);
});

test('a pick narrows the rows, and Clear filters brings them back', async () => {
  await draw();

  await pill('npm 1').click();
  await expect.poll(rows).toBe(1);
  await pill('None 1').click();
  await expect.poll(rows).toBe(1);

  await page.getByRole('button', { name: 'Clear filters' }).click();
  await expect.poll(rows).toBe(3);
  await expect.element(pill('Any')).toHaveAttribute('aria-checked', 'true');
});

test('on a phone a pick in the sheet adds to the badge', async () => {
  await draw(390);
  await page.getByRole('button', { name: 'Filters' }).click();

  await pill('container 1').click();

  await expect
    .poll(() => document.querySelector('#filters-button')?.textContent)
    .toContain('1');
});
