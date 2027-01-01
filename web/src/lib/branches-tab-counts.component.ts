import { afterEach, beforeEach, expect, test } from 'vitest';
import { page } from 'vitest/browser';
import { render } from 'vitest-browser-svelte';
import generated from '../../../tests/generated/forge-capabilities.json';
import Branches from '../routes/(app)/+page.svelte';
import {
  resetDashboardRead,
  settleDashboardRead,
} from './dashboard-read.svelte.js';
import NavPills from './shell/NavPills.svelte';
import { viewTabName } from './shell/nav-labels.js';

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
  window.fetch = ((input: RequestInfo | URL) => {
    const url = String(input);
    if (url.includes('/api/v1/scheduled-workflows'))
      return Promise.resolve(
        Response.json({ workflows: [scheduled], unread: [] }),
      );
    if (url.includes('/api/v1/main-branches'))
      return Promise.resolve(Response.json(later));
    return new Promise<Response>(() => {});
  }) as typeof fetch;
  await page.viewport(1280, 900);
});

afterEach(() => {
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
