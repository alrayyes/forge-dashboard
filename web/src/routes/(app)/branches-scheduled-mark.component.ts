import axe from 'axe-core';
import { afterEach, beforeEach, expect, test } from 'vitest';
import { page } from 'vitest/browser';
import { render } from 'vitest-browser-svelte';
import {
  resetDashboardRead,
  settleDashboardRead,
} from '#lib/data/dashboard-read.svelte.js';
import { readCookieState, saveState } from '#lib/features/filters/index.js';
import generated from '../../../../tests/generated/forge-capabilities.json';
import Branches from './+page.svelte';
import '../../style.css';

// A Branches row's one mark for its scheduled runs opens the Scheduled runs
// tab, narrowed to that forge and repository. Its words are row-marks.test.ts's.

const realFetch = window.fetch;
const now = () => new Date().toISOString();

const run = (extra = {}) => ({
  workflow: 'nightly.yml',
  name: 'nightly',
  url: '',
  hideId: 'r',
  finishedAt: null,
  ...extra,
});

function row(fullName: string, extra: Record<string, unknown> = {}) {
  return {
    forge: 'github',
    fullName,
    url: `https://example.test/${fullName}`,
    branch: 'main',
    status: 'passed',
    staleSince: null,
    commit: null,
    runUrl: null,
    failingJobs: [],
    deployments: [],
    ...extra,
  };
}

const rows = [
  row('demo/widgets', {
    scheduledFailures: [run()],
    missedSchedules: [run()],
    inactiveSchedules: [run()],
  }),
  row('demo/gadgets', { missedSchedules: [run(), run()] }),
  row('demo/quiet', { inactiveSchedules: [run({ hidden: true })] }),
];

const workflow = {
  forge: 'github',
  fullName: 'demo/gadgets',
  workflow: 'nightly.yml',
  name: 'nightly',
  url: 'https://example.test/wf',
  schedules: [{ cron: '0 3 * * *' }],
  state: 'active',
  dispatchable: false,
  since: '2026-01-01T00:00:00Z',
  nextRunAt: null,
  lastRunStatus: 'run',
  lastRunReadAt: now(),
  lastRun: null,
  failingSince: null,
  missed: null,
  rerun: null,
  runByHand: null,
  lastRunByHand: null,
};

beforeEach(async () => {
  window.fetch = ((input: RequestInfo | URL) => {
    const url = String(input instanceof Request ? input.url : input);
    return url.includes('/api/v1/scheduled-workflows')
      ? Promise.resolve(Response.json({ workflows: [workflow], unread: [] }))
      : new Promise<Response>(() => {});
  }) as typeof fetch;
  await page.viewport(1280, 900);
  const forges = [
    {
      forge: 'github',
      reachable: true,
      repoCount: 3,
      capabilities: generated.forges.github,
    },
  ];
  settleDashboardRead({
    generatedAt: now(),
    forges,
    repos: [],
    pullRequests: [],
    issues: [],
    firstRefreshDone: true,
    mainBranches: {
      generatedAt: now(),
      forges,
      counts: { failed: 0, running: 0, none: 0, passed: 3, total: 3 },
      branches: rows,
    },
  } as never);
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

const marks = (tone: string) =>
  [...document.querySelectorAll(`.needs-${tone}`)].map((c) =>
    c.textContent?.replace(/\s+/g, ' ').trim(),
  );

test('each repository has one mark, red once a run failed', async () => {
  await render(Branches);

  await expect
    .poll(() => marks('red'))
    .toEqual([
      '3 scheduled runs need you (needs you), show scheduled runs of demo/widgets',
    ]);
  expect(marks('amber')).toEqual([
    '2 scheduled runs missed (needs you), show scheduled runs of demo/gadgets',
  ]);
  const results = await axe.run(document.body, {
    runOnly: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'],
  });
  expect(results.violations).toEqual([]);
});

test('the mark opens the Scheduled runs tab narrowed to the repository', async () => {
  await render(Branches);
  const mark = page.getByRole('button', { name: /^2 scheduled runs missed/ });
  await expect.element(mark).toBeVisible();
  expect(mark.element().getAttribute('aria-haspopup')).toBeNull();

  await mark.click();

  await expect
    .poll(
      () =>
        document.querySelector<HTMLSelectElement>('#sched-repository')?.value,
    )
    .toBe('github:demo/gadgets');
  expect(location.hash).toBe('#scheduled');
  await expect
    .element(page.getByRole('button', { name: /^Filters.*1/ }))
    .toBeInTheDocument();
  await expect
    .poll(() => document.activeElement)
    .toBe(document.querySelector('[role="tab"][aria-selected="true"]'));
});

test('the mark clears an earlier status, forge and search, and keeps the sort', async () => {
  saveState({
    ...readCookieState(),
    branches: {
      scheduledStatus: 'failed',
      scheduledForge: 'forgejo',
      scheduledRepo: 'github:demo/widgets',
      scheduledSearch: 'nightly',
      scheduledSort: 'repo',
    },
  });
  await render(Branches);

  await page.getByRole('button', { name: /^2 scheduled runs missed/ }).click();

  await expect
    .poll(() => readCookieState().branches)
    .toMatchObject({
      scheduledStatus: 'all',
      scheduledForge: 'all',
      scheduledRepo: 'github:demo/gadgets',
      scheduledSearch: '',
      scheduledSort: 'repo',
    });
  await expect
    .poll(
      () => document.querySelector<HTMLInputElement>('#sched-search')?.value,
    )
    .toBe('');
  expect(document.querySelector<HTMLSelectElement>('#sched-sort')?.value).toBe(
    'repo',
  );
});
