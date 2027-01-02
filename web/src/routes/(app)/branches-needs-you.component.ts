import { afterEach, beforeEach, expect, test } from 'vitest';
import { page } from 'vitest/browser';
import { render } from 'vitest-browser-svelte';
import { resetDashboardRead } from '#lib/data/dashboard-read.svelte.js';
import { resetForgeCapabilities } from '#lib/data/forges.js';
import { teachShippedForges } from '#lib/data/forges-fixture.js';
import Branches from './+page.svelte';

// What needs the account has its own page. Branches keeps what a row says about
// it, and says all is well from the branches alone. No server behind it.

const realFetch = window.fetch;

const branch = {
  forge: 'github',
  fullName: 'acme/target',
  url: 'https://example.test/acme/target',
  branch: 'main',
  status: 'passed',
  commit: {
    sha: 'd98f3c2',
    subject: 'fix: a change',
    author: 'somebody',
    committedAt: new Date().toISOString(),
  },
  failingJobs: [],
  finishedAt: null,
  durationSeconds: null,
  runUrl: '',
  staleSince: null,
};

const alert = {
  forge: 'github',
  fullName: 'acme/target',
  number: 7,
  secretType: 'Example API Token',
  validity: 'active',
  createdAt: new Date().toISOString(),
  url: 'https://example.test/acme/target/alerts/7',
};

const vulnerabilityReport = {
  forge: 'github',
  fullName: 'acme/target',
  id: 'GHSA-aaaa-bbbb-cccc',
  title: 'A title only the dialog may show',
  severity: 'high',
  createdAt: new Date().toISOString(),
  url: 'https://example.test/acme/target/security/advisories/1',
};

const offlineRunner = {
  forge: 'github',
  fullName: 'acme/target',
  name: 'demo-runner-1',
  noRunnerOnline: true,
  offlineSince: new Date().toISOString(),
  url: 'https://example.test/acme/target/settings/actions/runners',
};

let runners: (typeof offlineRunner)[] = [];
let rows: (typeof branch)[] = [branch];
let alerts: (typeof alert)[] = [];
let reports: (typeof vulnerabilityReport)[] = [];

// What each read of the page answers with, as things stand.
const reads: Record<string, () => Response> = {
  '/api/v1/secret-alerts': () => Response.json({ alerts }),
  '/api/v1/offline-runners': () => Response.json({ runners }),
  '/api/v1/vulnerability-reports': () => Response.json({ reports }),
  '/api/v1/main-branches': () =>
    Response.json({
      generatedAt: new Date().toISOString(),
      forges: [],
      branches: rows,
    }),
};

beforeEach(async () => {
  teachShippedForges();
  await page.viewport(1280, 844);
  alerts = [alert];
  reports = [];
  runners = [];
  rows = [branch];
  window.fetch = ((input: RequestInfo | URL) => {
    const url = String(input instanceof Request ? input.url : input);
    const found = Object.entries(reads).find(([path]) => url.includes(path));
    if (found) return Promise.resolve(found[1]());
    return Promise.resolve(new Response('{}', { status: 404 }));
  }) as typeof fetch;
});

afterEach(() => {
  window.fetch = realFetch;
  resetDashboardRead();
  resetForgeCapabilities();
  localStorage.clear();
});

test('what needs the account is not listed here', async () => {
  runners = [offlineRunner];
  await render(Branches);

  await expect
    .poll(() => page.getByTestId('main-branch-row').query())
    .not.toBeNull();
  await expect.element(page.getByTestId('main-branch-secrets')).toBeVisible();
  expect(page.getByRole('heading', { name: /Needs you/ }).query()).toBeNull();
  expect(page.getByText('Leaked secret in acme/target.').query()).toBeNull();
});

test('all green depends on the branches alone', async () => {
  runners = [offlineRunner];
  await render(Branches);

  await expect.element(page.getByTestId('all-green')).toBeVisible();
});

test('a queued run says it waits when no runner is online, in the row', async () => {
  alerts = [];
  runners = [offlineRunner];
  rows = [
    {
      ...branch,
      status: 'running',
      queuedOnly: true,
      checks: { passed: 0, running: 0, waiting: 2, failed: 0 },
    } as typeof branch,
  ];
  await render(Branches);

  await expect
    .element(
      page.getByText('No runner is online to take this run.', { exact: false }),
    )
    .toBeVisible();
  const row = page.getByTestId('main-branch-row');
  await expect
    .poll(() => row.element().textContent?.replace(/\s+/g, ' '))
    .toContain('committed just now');
  expect(row.element().textContent).not.toContain('Running');
});

test('a running branch is not said to wait while a runner is online', async () => {
  alerts = [];
  runners = [{ ...offlineRunner, noRunnerOnline: false }];
  rows = [
    {
      ...branch,
      status: 'running',
      queuedOnly: true,
      checks: { passed: 0, running: 0, waiting: 2, failed: 0 },
    } as typeof branch,
  ];
  await render(Branches);

  await expect
    .poll(() => page.getByTestId('main-branch-row').query())
    .not.toBeNull();
  expect(
    page.getByText('No runner is online to take this run.').query(),
  ).toBeNull();
});

test('a repository with a leaked secret gets one pill that opens the security alerts', async () => {
  await render(Branches);

  const pill = page.getByTestId('main-branch-secrets');
  await expect.element(pill).toBeVisible();
  await expect
    .poll(() => pill.element().textContent?.trim())
    .toBe('1 leaked secret');
  // A boxed pill that acts carries no underline (#8613).
  expect(getComputedStyle(pill.element()).textDecorationLine).toBe('none');

  await pill.click();
  await expect
    .element(page.getByRole('heading', { name: 'Security alerts' }))
    .toBeVisible();
  await expect.element(page.getByTestId('secret-alert-row')).toBeVisible();
});

test('a branch with a Needs you line says so on its row, and only that', async () => {
  rows = [
    {
      ...branch,
      deployments: [
        {
          environment: 'production',
          state: 'failed',
          sha: 'd98f3c2',
          tag: 'v1.2.0',
          at: new Date().toISOString(),
          url: '',
        },
      ],
    } as typeof branch,
    { ...branch, fullName: 'acme/quiet' },
  ];
  await render(Branches);

  await expect
    .poll(() =>
      [...document.querySelectorAll('.needs-red')].map((c) =>
        c.textContent?.replace(/\s+/g, ' ').trim(),
      ),
    )
    .toEqual([
      'Deployment failed (needs you), show deployments of acme/target',
    ]);
});
