import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { page } from 'vitest/browser';
import { render } from 'vitest-browser-svelte';
import {
  resetDashboardRead,
  settleDashboardRead,
} from '#lib/data/dashboard-read.svelte.js';
import NavPills from '#lib/shell/NavPills.svelte';
import { viewTabName } from '#lib/shell/nav-labels.js';
import generated from '../../../../tests/generated/forge-capabilities.json';
import Branches from './+page.svelte';

// The counts on the Branches page's tabs, before any tab but the first has
// been opened (#9375).

const realFetch = window.fetch;

// What the app's layout hands down.
const context = new Map([['tab-counts', { Pills: NavPills, viewTabName }]]);

const forges = [
  {
    forge: 'github',
    reachable: true,
    repoCount: 1,
    capabilities: generated.forges.github,
  },
];

const scheduled = {
  forge: 'github',
  fullName: 'acme/shop',
  workflow: 'nightly.yml',
  name: 'nightly',
  url: 'https://example.test/wf',
  schedules: [{ cron: '0 3 * * *' }],
  state: 'active',
  dispatchable: false,
  since: '2026-01-01T00:00:00Z',
  nextRunAt: null,
  lastRunStatus: 'run',
  lastRunReadAt: new Date().toISOString(),
  lastRun: {
    id: 1,
    status: 'failure',
    url: 'https://example.test/run/1',
    commit: 'd98f3c2',
    startedAt: new Date().toISOString(),
    finishedAt: new Date().toISOString(),
  },
  failingSince: null,
  missed: null,
  rerun: null,
  runByHand: null,
  lastRunByHand: null,
};

// What GET /api/v1/main-branches answers with, once the page asks again.
let later: unknown;

// The scheduled runs the server lists, and whether each read of them said it
// was the page's own.
let listed: object[] = [];
let reads: boolean[] = [];
let clock = 0;

function snapshot(status: string, deploying: string) {
  const read = {
    generatedAt: new Date().toISOString(),
    forges,
    repos: [],
    pullRequests: [],
    issues: [],
    firstRefreshDone: true,
    mainBranches: {
      generatedAt: new Date().toISOString(),
      forges,
      branches: [
        {
          forge: 'github',
          fullName: 'acme/shop',
          url: 'https://example.test/shop',
          branch: 'main',
          status,
          staleSince: null,
          commit: null,
          finishedAt: null,
          durationSeconds: 0,
          latestRelease: null,
          runUrl: '',
          failingJobs: [],
          checks: {
            passed: 0,
            running: 0,
            waiting: 0,
            failed: 0,
            skipped: 0,
            unknown: 0,
          },
          environments: {
            total: 1,
            historyComplete: true,
            items: [
              {
                name: 'production',
                attempt: {
                  state: deploying,
                  sha: 'd98f3c2',
                  fullSha: 'd98f3c2000000000000000000000000000000000',
                  at: new Date().toISOString(),
                },
              },
            ],
          },
        },
      ],
    },
  };
  later = read.mainBranches;
  settleDashboardRead(read as never);
}

beforeEach(async () => {
  listed = [scheduled];
  reads = [];
  clock = 0;
  window.fetch = ((input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    if (url.includes('/api/v1/scheduled-workflows')) {
      reads.push(new Headers(init?.headers).has('X-Background-Read'));
      return Promise.resolve(Response.json({ workflows: listed, unread: [] }));
    }
    if (url.includes('/api/v1/main-branches'))
      return Promise.resolve(Response.json(later));
    return new Promise<Response>(() => {});
  }) as typeof fetch;
  await page.viewport(1280, 900);
});

afterEach(() => {
  vi.restoreAllMocks();
  history.replaceState(history.state, '', location.pathname + location.search);
  window.fetch = realFetch;
  resetDashboardRead();
  localStorage.clear();
});

const tabNames = () =>
  [...document.querySelectorAll('[role="tab"]')].map(
    (t) => t.getAttribute('aria-label') ?? t.textContent?.trim(),
  );

test('every tab counts what needs a look, without being opened', async () => {
  snapshot('failed', 'running');
  await render(Branches, { context });

  await expect
    .poll(tabNames)
    .toEqual([
      'Branches 1, 1 failing',
      'Scheduled runs 1, 1 failing',
      'Deployments 1, 1 running',
    ]);
});

test('the counts follow a later snapshot, and a pass leaves the name alone', async () => {
  snapshot('failed', 'running');
  await render(Branches, { context });
  await expect.poll(() => tabNames()[0]).toBe('Branches 1, 1 failing');

  snapshot('passed', 'waiting');
  // The page reads again when its tab is shown.
  document.dispatchEvent(new Event('visibilitychange'));

  await expect.poll(() => tabNames()[0]).toBe('Branches');
  await expect.poll(() => tabNames()[2]).toBe('Deployments 1, 1 queued');
});

// What the minute poll does.
function aMinuteLater() {
  vi.restoreAllMocks();
  clock += 61_000;
  const now = Date.now() + clock;
  vi.spyOn(Date, 'now').mockReturnValue(now);
  document.dispatchEvent(new Event('visibilitychange'));
}

async function opened() {
  snapshot('passed', 'running');
  const view = await render(Branches, { context });
  await expect.poll(() => tabNames()[1]).toBe('Scheduled runs 1, 1 failing');
  return view;
}

const openTab = async (name: RegExp) => {
  await page.getByRole('tab', { name }).click();
  await expect
    .element(page.getByRole('tab', { name }))
    .toHaveAttribute('aria-selected', 'true');
};

test('a minute later the shut tab counts what the server now lists', async () => {
  await opened();

  listed = [scheduled, { ...scheduled, workflow: 'weekly.yml' }];
  aMinuteLater();

  await expect.poll(() => tabNames()[1]).toBe('Scheduled runs 2, 2 failing');
  expect(reads).toEqual([true, true]);
});

test('nothing is read for the count while paused', async () => {
  await opened();
  await page.getByRole('switch', { name: 'Live updates' }).click();

  aMinuteLater();
  expect(reads).toHaveLength(1);

  // Nor on the way back from the tab, which has handed its rows over.
  await openTab(/Scheduled runs/);
  await expect.poll(() => reads.length).toBe(2);
  await openTab(/Branches/);
  expect(reads).toHaveLength(2);
});

test('going between Branches and Deployments reads nothing again', async () => {
  await opened();

  await openTab(/Deployments/);
  await openTab(/Branches/);

  expect(reads).toHaveLength(1);
});

test('an address naming Scheduled runs reads once, and the tab is counted', async () => {
  history.replaceState(history.state, '', '#scheduled');

  await opened();

  expect(reads).toEqual([false]);
});

test('nothing is read once the page is gone', async () => {
  const view = await opened();
  await view.unmount();

  aMinuteLater();

  expect(reads).toHaveLength(1);
});
