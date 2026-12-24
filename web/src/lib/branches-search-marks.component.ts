import axe from 'axe-core';
import { afterEach, beforeEach, expect, test } from 'vitest';
import { page } from 'vitest/browser';
import { render } from 'vitest-browser-svelte';
import Branches from '../routes/(app)/+page.svelte';
import { resetDashboardRead } from './dashboard-read.svelte.js';
import '../style.css';

// A search marks what made each Main branches row match (#8470).

const realFetch = window.fetch;
const repo = 'https://example.test/demo/owl';
const full = 'd98f3c2a41b0e7c6f5d4a3b2c1d0e9f8a7b6c5d4';
const BRANCH = `release/${'a-rather-long-branch-name-'.repeat(8)}needle`;

const body = {
  generatedAt: new Date().toISOString(),
  forges: [],
  branches: [
    {
      forge: 'foundry',
      fullName: 'demo/owl',
      url: repo,
      branch: BRANCH,
      status: 'failed',
      commit: {
        sha: 'd98f3c2',
        fullSha: full,
        url: `${repo}/commit/${full}`,
        subject: 'fix: retry (#404) timeout',
        author: 'helper[bot]',
        committedAt: new Date().toISOString(),
      },
      failingJobs: ['lint', 'unit', 'build', 'e2e', 'deploy windows'],
      finishedAt: new Date().toISOString(),
      durationSeconds: 60,
      runUrl: 'https://example.test/run/1',
      checks: {},
      latestRelease: null,
      staleSince: null,
    },
  ],
};

beforeEach(() => {
  window.fetch = ((input: RequestInfo | URL) => {
    const at = String(input instanceof Request ? input.url : input);
    return Promise.resolve(
      at.includes('/api/v1/main-branches')
        ? new Response(JSON.stringify(body))
        : new Response('{}', { status: 404 }),
    );
  }) as typeof fetch;
});

afterEach(() => {
  window.fetch = realFetch;
  resetDashboardRead();
  localStorage.clear();
  for (const cookie of document.cookie.split(';')) {
    const name = cookie.split('=')[0].trim();
    if (name) document.cookie = `${name}=; max-age=0; path=/`;
  }
});

const box = () => page.getByRole('searchbox');

async function search(query: string, width = 1280) {
  await page.viewport(width, 844);
  const screen = await render(Branches);
  await expect
    .poll(() => screen.container.querySelector('.commit-copy'))
    .not.toBeNull();
  await box().fill(query);
}

const marks = (within: string) =>
  [...document.querySelectorAll(`${within} mark`)]
    .map((m) => m.textContent)
    .join('');

for (const [field, query, where] of [
  ['repository', 'OWL', '.mb-repo'],
  ['branch', 'needle', '.mb-meta .ref-chip'],
  ['short hash', '8f3c', '.mb-sha'],
  ['author', 'help', '.author-name'],
  ['bot tag', 'bot', '.bot-tag'],
  ['job name', 'lin', '.job-chip'],
] as const) {
  test(`marks a match in the ${field}`, async () => {
    await search(query);

    await expect
      .poll(() => marks(where).toLowerCase())
      .toBe(query.toLowerCase());
    await expect.element(box()).toHaveFocus();
  });
}

test('marks a match that runs across a linked reference', async () => {
  await search('404) tim');

  await expect.poll(() => marks('.mb-subject')).toBe('404) tim');
  await expect.poll(() => marks('.mb-ref')).toBe('404');
});

test('shows a matched job that was behind "+N more"', async () => {
  await search('windows');

  await expect
    .element(page.getByRole('button', { name: 'deploy windows failed' }))
    .toBeVisible();
  expect(marks('.job-chip')).toBe('windows');
  expect(page.getByTestId('failed-job-more').element().textContent).toContain(
    '+2 more',
  );
});

test('opens a cut branch name whose match is past the cut', async () => {
  await search('needle', 390);

  await expect
    .poll(() => {
      const mark = document.querySelector('.ref-chip-text mark');
      const name = mark?.closest('.ref-chip-text');
      if (!mark || !name) return false;
      const m = mark.getBoundingClientRect();
      const n = name.getBoundingClientRect();
      return m.right <= n.right + 1 && (m.top + m.bottom) / 2 <= n.bottom;
    })
    .toBe(true);
  expect(document.documentElement.scrollWidth).toBeLessThanOrEqual(390);
});

test('leaves a name alone when the match is before the cut', async () => {
  await search('release', 390);

  await expect.poll(() => marks('.ref-chip')).toBe('release');
  expect(document.querySelector('[data-open-cut]')).toBeNull();
});

test('flashes the marks once the typing stops, and axe is clean', async () => {
  await search('owl');

  await expect
    .poll(() => document.querySelector('mark[data-flash]'))
    .not.toBeNull();
  expect(
    (
      await axe.run(document.body, {
        runOnly: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'],
      })
    ).violations,
  ).toEqual([]);
});

test('a phone keeps a long branch name inside its row', async () => {
  await search('owl', 390);

  await expect.poll(() => marks('.mb-repo')).toBe('owl');
  expect(document.documentElement.scrollWidth).toBeLessThanOrEqual(390);
});
