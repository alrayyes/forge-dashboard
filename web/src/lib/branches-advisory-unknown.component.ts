import axe from 'axe-core';
import { afterEach, beforeEach, expect, test } from 'vitest';
import { page } from 'vitest/browser';
import { render } from 'vitest-browser-svelte';
import Branches from '../routes/(app)/+page.svelte';
import {
  resetDashboardRead,
  settleDashboardRead,
} from './dashboard-read.svelte.js';

// The advisories filter's Unknown choice (#6138): the choices cover every row,
// and Unknown stays drawn, dimmed and pressable, when no row has it (#8494).

const realFetch = window.fetch;

const row = (fullName: string, advisories?: object) => ({
  forge: 'foundry',
  fullName,
  url: `https://example.test/${fullName}`,
  branch: 'main',
  status: 'passed',
  commit: {
    sha: 'd98f3c2',
    subject: 'fix: a change',
    author: 'somebody',
    committedAt: new Date().toISOString(),
  },
  failingJobs: [],
  finishedAt: new Date().toISOString(),
  durationSeconds: 60,
  runUrl: `https://example.test/${fullName}/actions/runs/1`,
  staleSince: null,
  ...(advisories ? { advisories } : {}),
});

const NO_MATCH = 'Nothing matches with the other filters';

const clean = row('acme/clean', { state: 'known', count: 0 });
const unsure = row('acme/unsure', { state: 'unknown', count: 0 });
const silent = row('acme/silent');

function settle(branches: object[]) {
  settleDashboardRead({
    generatedAt: new Date().toISOString(),
    forges: [],
    repos: [],
    pullRequests: [],
    issues: [],
    firstRefreshDone: true,
    mainBranches: {
      generatedAt: new Date().toISOString(),
      forges: [],
      counts: {
        failed: 0,
        running: 0,
        none: 0,
        passed: branches.length,
        total: branches.length,
      },
      branches,
    },
  } as never);
}

// The other alert lists, all empty: a row is only clean once they are read.
const EMPTY_LISTS: [string, object][] = [
  ['/api/v1/secret-alerts', { alerts: [] }],
  ['/api/v1/vulnerability-reports', { reports: [] }],
  ['/api/v1/code-scanning-alerts', { alerts: [] }],
];

let failing = '';

beforeEach(() => {
  failing = '';
  window.fetch = ((input: RequestInfo | URL) => {
    const url = String(input instanceof Request ? input.url : input);
    if (failing && url.includes(failing))
      return Promise.resolve(new Response(null, { status: 500 }));
    const list = EMPTY_LISTS.find(([path]) => url.includes(path));
    if (list) return Promise.resolve(Response.json(list[1]));
    return new Promise<Response>(() => {});
  }) as typeof fetch;
});

afterEach(() => {
  window.fetch = realFetch;
  resetDashboardRead();
  delete document.documentElement.dataset.theme;
  for (const cookie of document.cookie.split(';')) {
    const name = cookie.split('=')[0].trim();
    // biome-ignore lint/suspicious/noDocumentCookie: clearing test state
    if (name) document.cookie = `${name}=; max-age=0; path=/`;
  }
  localStorage.clear();
});

const rows = () =>
  [...document.querySelectorAll('[data-testid="main-branch-row"]')].map(
    (r) => r.textContent?.match(/acme\/\w+/)?.[0],
  );
const pill = (name: string) =>
  [
    ...document.querySelectorAll<HTMLButtonElement>(
      '[aria-labelledby="mb-advisories-label"] .filter-pill',
    ),
  ].find((b) => b.textContent?.trim().startsWith(name));
const label = (name: string) =>
  pill(name)?.textContent?.replace(/\s+/g, ' ').trim();

test('Unknown has the question-mark glyph and lists the rows with no answer', async () => {
  await page.viewport(1280, 844);
  settle([clean, unsure, silent]);
  await render(Branches);
  await expect.poll(() => rows().length).toBe(3);

  await expect.poll(() => label('Unknown')).toBe('Unknown 2');
  expect(pill('Unknown')?.querySelector('[data-glyph="question"]')).not.toBe(
    null,
  );
  expect(document.body.textContent).not.toContain('neither choice');

  pill('Unknown')?.click();
  await expect
    .poll(() => rows().sort())
    .toEqual(['acme/silent', 'acme/unsure']);
});

test('Any stays selected until the alert lists are read', async () => {
  const answer = window.fetch;
  const held: (() => void)[] = [];
  window.fetch = ((input: RequestInfo | URL) =>
    new Promise<Response>((resolve) => {
      held.push(() => resolve(answer(input)));
    })) as typeof fetch;
  await page.viewport(1280, 844);
  settle([clean]);
  await render(Branches);
  await expect.poll(() => rows().length).toBe(1);

  // Unread lists make every row Unknown, which is no answer to show.
  expect(label('Unknown')).toBe('Unknown 1');
  expect(pill('Any')?.getAttribute('aria-checked')).toBe('true');
  expect(pill('Any')?.checkVisibility()).toBe(true);
  expect(pill('Unknown')?.getAttribute('aria-checked')).toBe('false');

  for (const release of held) release();
  await expect
    .poll(() => pill('No alerts')?.getAttribute('aria-checked'))
    .toBe('true');
});

test('with no unknown row Unknown is dimmed, says why and can be pressed', async () => {
  await page.viewport(1280, 844);
  settle([clean]);
  await render(Branches);
  await expect.poll(() => rows().length).toBe(1);

  await expect.poll(() => label('Unknown')).toBe('Unknown 0');
  expect(pill('Unknown')?.disabled).toBe(false);
  expect(pill('Unknown')?.dataset.noMatch).toBe('true');
  expect(pill('Unknown')?.title).toBe(NO_MATCH);
});

test('unknown rows hidden by another filter leave a true reason', async () => {
  await page.viewport(1280, 844);
  settle([clean, unsure]);
  await render(Branches);
  await expect.poll(() => rows().length).toBe(2);

  await page.getByRole('searchbox').fill('clean');
  await expect.poll(() => rows()).toEqual(['acme/clean']);

  await expect.poll(() => label('Unknown')).toBe('Unknown 0');
  expect(pill('Unknown')?.disabled).toBe(false);
  expect(pill('Unknown')?.dataset.noMatch).toBe('true');
  expect(pill('Unknown')?.title).toBe(NO_MATCH);
});

test('an active Unknown stays enabled when the search leaves it nothing', async () => {
  await page.viewport(1280, 844);
  settle([clean, unsure]);
  await render(Branches);
  await expect.poll(() => rows().length).toBe(2);
  // Until the alert lists are read every row is Unknown, which is no pick.
  await expect.poll(() => label('Unknown')).toBe('Unknown 1');
  pill('Unknown')?.click();
  await expect.poll(() => rows()).toEqual(['acme/unsure']);

  await page.getByRole('searchbox').fill('clean');
  await expect.poll(() => rows().length).toBe(0);

  await expect.poll(() => label('Unknown')).toBe('Unknown 0');
  expect(pill('Unknown')?.disabled).toBe(false);
  expect(pill('Unknown')?.getAttribute('aria-checked')).toBe('true');
});

test.each(EMPTY_LISTS)(
  'a clean repository is Unknown when %s cannot be read',
  async (path) => {
    failing = path;
    await page.viewport(1280, 844);
    settle([clean]);
    await render(Branches);
    await expect.poll(() => rows().length).toBe(1);

    expect(label('No alerts')).toBe('No alerts 0');
    expect(label('Unknown')).toBe('Unknown 1');
  },
);

test.each(['light', 'dark'])(
  'the choices are axe clean and fit, enabled and disabled, %s',
  async (theme) => {
    document.documentElement.dataset.theme = theme;
    settle([clean, unsure]);
    await render(Branches);
    await expect.poll(() => rows().length).toBe(2);

    for (const width of [390, 820, 1280]) {
      await page.viewport(width, 844);
      const sheet = width === 390;
      if (sheet) document.getElementById('filters-button')?.click();
      await expect
        .poll(() => pill('Unknown')?.getClientRects().length)
        .toBeGreaterThan(0);
      expect(document.documentElement.scrollWidth).toBeLessThanOrEqual(width);
      const result = await axe.run(document.body, {
        runOnly: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'],
      });
      expect(
        result.violations.map((v) => v.id),
        `${width}px`,
      ).toEqual([]);
      if (sheet) document.getElementById('filter-sheet-show')?.click();
    }
  },
);
