import { afterEach, beforeEach, expect, test } from 'vitest';
import { page } from 'vitest/browser';
import { render } from 'vitest-browser-svelte';
import { resetDashboardRead } from '#lib/data/dashboard-read.svelte.js';
import {
  firstRefresh,
  setFirstRefresh,
} from '#lib/data/first-refresh.svelte.js';
import Branches from './+page.svelte';

// The page's own read and the layout's first flag race each other: the list can
// be answered empty before the first refresh finished, while the first flag the
// page sees already says it did.
// https://github.com/alrayyes/forge-dashboard/issues/8619

const realFetch = window.fetch;
const realEventSource = window.EventSource;

const row = (fullName: string) => ({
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
});

const list = (names: string[]) => ({
  generatedAt: new Date().toISOString(),
  forges: [],
  branches: names.map(row),
});

const rows = () =>
  document.querySelectorAll('[data-testid="main-branch-row"]').length;

// The page's reads of its list, each held until the test answers it.
let reads: ((names: string[]) => void)[] = [];

beforeEach(async () => {
  await page.viewport(1280, 844);
  reads = [];
  firstRefresh.done = undefined;
  firstRefresh.settled = false;
  // A stream that never opens, so only the page's own reads bring rows.
  window.EventSource = class {
    readyState = 0;
    close() {}
    addEventListener() {}
  } as unknown as typeof EventSource;
  window.fetch = ((input: RequestInfo | URL) => {
    const url = String(input instanceof Request ? input.url : input);
    if (url.includes('/api/v1/main-branches')) {
      return new Promise<Response>((resolve) => {
        reads.push((names) =>
          resolve(new Response(JSON.stringify(list(names)), { status: 200 })),
        );
      });
    }
    return Promise.resolve(new Response('{}', { status: 404 }));
  }) as typeof fetch;
});

afterEach(() => {
  window.fetch = realFetch;
  window.EventSource = realEventSource;
  resetDashboardRead();
  firstRefresh.done = undefined;
  firstRefresh.settled = false;
  localStorage.clear();
});

test('reads again when the list was answered empty before the first flag', async () => {
  await render(Branches);
  await expect.poll(() => reads.length).toBe(1);
  reads[0]([]);

  setFirstRefresh(true);

  await expect.poll(() => reads.length).toBe(2);
  reads[1](['acme/one', 'acme/two']);
  await expect.poll(rows).toBe(2);
});

test('reads again when a read sent before the first flag answers empty after it', async () => {
  await render(Branches);
  await expect.poll(() => reads.length).toBe(1);

  setFirstRefresh(true);
  reads[0]([]);

  await expect.poll(() => reads.length).toBe(2);
  reads[1](['acme/one']);
  await expect.poll(rows).toBe(1);
});

test('reads no more when the list had rows', async () => {
  await render(Branches);
  await expect.poll(() => reads.length).toBe(1);
  reads[0](['acme/one']);
  await expect.poll(rows).toBe(1);

  setFirstRefresh(true);

  await new Promise((resolve) => requestAnimationFrame(resolve));
  expect(reads.length).toBe(1);
});

test('reads an empty list once when the first refresh was already done', async () => {
  setFirstRefresh(true);
  await render(Branches);
  await expect.poll(() => reads.length).toBe(1);
  reads[0]([]);

  await expect
    .poll(() => document.querySelector('[data-testid="no-repos"]'))
    .not.toBeNull();
  expect(reads.length).toBe(1);
});
