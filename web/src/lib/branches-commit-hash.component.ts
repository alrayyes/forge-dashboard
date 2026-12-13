import axe from 'axe-core';
import { afterEach, beforeEach, expect, test } from 'vitest';
import { page } from 'vitest/browser';
import { render } from 'vitest-browser-svelte';
import Branches from '../routes/(app)/+page.svelte';
import {
  resetDashboardRead,
  settleDashboardRead,
} from './dashboard-read.svelte.js';
import '../style.css';

// The head commit on a Main branches row: its targets on a phone, a tablet and
// a desktop, clear of the repository link above them (#6141).

const realFetch = window.fetch;
const full = 'd98f3c2a41b0e7c6f5d4a3b2c1d0e9f8a7b6c5d4';
const url = `https://example.test/o/a-repository-with-a-long-name/commit/${full}`;

const body = {
  generatedAt: new Date().toISOString(),
  forges: [],
  branches: [
    {
      forge: 'foundry',
      fullName: 'o/a-repository-with-a-long-name',
      url: 'https://example.test/o/a-repository-with-a-long-name',
      branch: 'main',
      status: 'passed',
      commit: {
        sha: 'd98f3c2',
        fullSha: full,
        url,
        subject: 'fix: a change',
        author: 'somebody',
        committedAt: new Date().toISOString(),
      },
      failingJobs: [],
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
        ? new Response(JSON.stringify(body), { status: 200 })
        : new Response('{}', { status: 404 }),
    );
  }) as typeof fetch;
});

afterEach(() => {
  window.fetch = realFetch;
  resetDashboardRead();
  document.documentElement.removeAttribute('data-theme');
});

async function draw(width: number) {
  await page.viewport(width, 844);
  const screen = await render(Branches);
  await expect
    .poll(() => screen.container.querySelector('.commit-copy'))
    .not.toBeNull();
  const one = (selector: string) =>
    screen.container.querySelector<HTMLElement>(selector)!;
  return {
    screen,
    repo: one('.mb-repo'),
    link: one('.commit-link'),
    copy: one('.commit-copy'),
  };
}

// The height over which a tap at the target's middle column lands on it.
function reach(target: HTMLElement) {
  target.scrollIntoView({ block: 'center' });
  const box = target.getBoundingClientRect();
  const x = box.left + box.width / 2;
  let hit = 0;
  for (let y = box.top - 40; y < box.bottom + 40; y += 1) {
    if (target.contains(document.elementFromPoint(x, y))) hit += 1;
  }
  return hit;
}

test('on a phone both are drawn 32px and reach 44px, the repo link too', async () => {
  const { repo, link, copy } = await draw(390);
  expect(copy.getBoundingClientRect().width).toBe(32);
  expect(copy.getBoundingClientRect().height).toBe(32);
  expect(link.getBoundingClientRect().height).toBe(32);
  expect(reach(copy)).toBeGreaterThanOrEqual(44);
  expect(reach(link)).toBeGreaterThanOrEqual(44);
  expect(reach(repo)).toBeGreaterThanOrEqual(44);
});

test.each([820, 1280])('at %ipx both targets are at least 24px', async (w) => {
  const { link, copy } = await draw(w);
  for (const target of [link, copy]) {
    const box = target.getBoundingClientRect();
    expect(box.width).toBeGreaterThanOrEqual(24);
    expect(box.height).toBeGreaterThanOrEqual(24);
    expect(reach(target)).toBeGreaterThanOrEqual(24);
  }
});

test.each(['light', 'dark'])('axe is clean on the row in %s', async (theme) => {
  document.documentElement.dataset.theme = theme;
  const { screen } = await draw(390);
  const result = await axe.run(
    screen.container.querySelector<HTMLElement>('.mb-list')!,
  );
  expect(result.violations.map((v) => v.id)).toEqual([]);
});

test('focus stays on the Copy button when a new commit arrives', async () => {
  let answer = () => {};
  const next = `0a1b2c3${full.slice(7)}`;
  const newer = {
    ...body,
    generatedAt: new Date(Date.now() + 5000).toISOString(),
    branches: [
      {
        ...body.branches[0],
        commit: { ...body.branches[0].commit, sha: '0a1b2c3', fullSha: next },
      },
    ],
  };
  window.fetch = ((input: RequestInfo | URL) => {
    const at = String(input instanceof Request ? input.url : input);
    if (!at.includes('/api/v1/main-branches')) {
      return Promise.resolve(new Response('{}', { status: 404 }));
    }
    return new Promise<Response>((resolve) => {
      answer = () => resolve(new Response(JSON.stringify(newer)));
    });
  }) as typeof fetch;
  settleDashboardRead({
    generatedAt: body.generatedAt,
    forges: [],
    repos: [],
    pullRequests: [],
    issues: [],
    firstRefreshDone: true,
    mainBranches: body,
  } as never);

  const { copy } = await draw(1280);
  copy.focus();
  answer();

  await expect
    .poll(() => copy.getAttribute('aria-label'))
    .toBe('Copy full commit hash 0a1b2c3');
  expect(document.activeElement).toBe(copy);
});
