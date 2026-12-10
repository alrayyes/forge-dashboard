import axe from 'axe-core';
import { afterEach, beforeEach, expect, test } from 'vitest';
import { page } from 'vitest/browser';
import { render } from 'vitest-browser-svelte';
import Branches from '../routes/(app)/+page.svelte';
import {
  resetDashboardRead,
  settleDashboardRead,
} from './dashboard-read.svelte.js';

// The Branches page, mounted where the layout already holds a dashboard read:
// its rows draw from that read in the same frame, and its own read only
// refreshes them. Rows from a newer answer are never replaced by an older one.

const realFetch = window.fetch;

const row = (fullName: string, subject = 'fix: a change') => ({
  forge: 'foundry',
  fullName,
  url: `https://example.test/${fullName}`,
  branch: 'main',
  status: 'passed',
  commit: {
    sha: 'd98f3c2',
    subject,
    author: 'somebody',
    committedAt: new Date().toISOString(),
  },
  failingJobs: [],
  finishedAt: new Date().toISOString(),
  durationSeconds: 60,
  runUrl: `https://example.test/${fullName}/actions/runs/1`,
  staleSince: null,
});

const list = (names: string[], generatedAt = new Date().toISOString()) => ({
  generatedAt,
  forges: [],
  counts: {
    failed: 0,
    running: 0,
    none: 0,
    passed: names.length,
    total: names.length,
  },
  branches: names.map((n) => row(n)),
});

const rows = () =>
  [
    ...document.querySelectorAll<HTMLElement>(
      '[data-testid="main-branch-row"]',
    ),
  ].map((r) => r.textContent ?? '');

// The page's own read, held until the test lets it answer.
let answer: (body: object | null) => void = () => {};

beforeEach(async () => {
  await page.viewport(1280, 844);
  window.fetch = ((input: RequestInfo | URL) => {
    const url = String(input instanceof Request ? input.url : input);
    if (url.includes('/api/v1/main-branches')) {
      return new Promise<Response>((resolve) => {
        answer = (body) =>
          resolve(
            body
              ? new Response(JSON.stringify(body), { status: 200 })
              : new Response('{}', { status: 500 }),
          );
      });
    }
    return Promise.resolve(new Response('{}', { status: 404 }));
  }) as typeof fetch;
});

afterEach(() => {
  window.fetch = realFetch;
  resetDashboardRead();
  for (const cookie of document.cookie.split(';')) {
    const name = cookie.split('=')[0].trim();
    // biome-ignore lint/suspicious/noDocumentCookie: clearing test state
    if (name) document.cookie = `${name}=; max-age=0; path=/`;
  }
  localStorage.clear();
});

const hold = (names: string[], generatedAt?: string) =>
  settleDashboardRead({
    generatedAt: generatedAt ?? new Date().toISOString(),
    forges: [],
    repos: [],
    pullRequests: [],
    issues: [],
    firstRefreshDone: true,
    mainBranches: list(names, generatedAt),
  } as never);

test('draws the rows of the held read at once, with no loading state, before its own read answers', async () => {
  hold(['acme/one', 'acme/two']);
  await render(Branches);

  await expect.poll(() => rows().length).toBe(2);
  expect(document.body.textContent).not.toContain('Loading the main branches');
  expect(document.querySelector('.list-region[aria-busy="true"]')).toBeNull();
  const violations = await axe.run(document.body, {
    runOnly: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'],
  });
  expect(violations.violations.map((v) => v.id)).toEqual([]);
});

test('its own read then refreshes the rows', async () => {
  hold(['acme/one']);
  await render(Branches);
  await expect.poll(() => rows().length).toBe(1);

  answer(
    list(['acme/one', 'acme/two'], new Date(Date.now() + 5000).toISOString()),
  );

  await expect.poll(() => rows().length).toBe(2);
});

test('an older read does not replace rows that are newer', async () => {
  hold(['acme/one', 'acme/two'], new Date(Date.now() + 60_000).toISOString());
  await render(Branches);
  await expect.poll(() => rows().length).toBe(2);

  answer(list(['acme/old'], new Date(Date.now() - 60_000).toISOString()));
  await new Promise((r) => setTimeout(r, 100));

  expect(rows().length).toBe(2);
  expect(rows().join(' ')).not.toContain('acme/old');
});

test('a failed read of its own keeps the held rows and shows no alert', async () => {
  hold(['acme/one']);
  await render(Branches);
  await expect.poll(() => rows().length).toBe(1);

  answer(null);
  await new Promise((r) => setTimeout(r, 100));

  expect(rows().length).toBe(1);
  expect(
    [...document.querySelectorAll('[role="alert"]')].filter(
      (el) => !(el as HTMLElement).hidden,
    ),
  ).toEqual([]);
});

test('with no read held it shows the loading state as before, then the rows', async () => {
  await render(Branches);

  await expect
    .poll(() => document.body.textContent)
    .toContain('Loading the main branches');
  answer(list(['acme/one']));

  await expect.poll(() => rows().length).toBe(1);
});
