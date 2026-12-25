import { expect, type Page, type Route } from '@playwright/test';
import { dashboardBody } from './dashboard-body-helper';
import { forgeHealth } from './forge-health-helper';
import { mainBranchesBody } from './main-branches-body-helper';
import { countFields, navCountsFor } from './nav-counts-helper';
import { test } from './server-fixture';

// The Branches page reads its list once and then every 60 seconds, so a first
// refresh that finishes in between must make it read again at once.
// https://github.com/alrayyes/forge-dashboard/issues/1729

function row(fullName: string) {
  return {
    forge: 'github',
    fullName,
    url: `https://example.com/${fullName}`,
    branch: 'main',
    status: 'passed',
    commit: {
      sha: 'd98f3c2',
      subject: `fix: change in ${fullName}`,
      author: 'sre-dev',
      committedAt: new Date().toISOString(),
    },
    failingJobs: [],
    finishedAt: new Date().toISOString(),
    durationSeconds: 60,
    runUrl: `https://example.com/${fullName}/actions/runs/1`,
    staleSince: null,
  };
}

function list(names: string[]) {
  return mainBranchesBody({
    generatedAt: new Date().toISOString(),
    counts: {
      failed: 0,
      running: 0,
      none: 0,
      passed: names.length,
      total: names.length,
    },
    branches: names.map(row),
  });
}

type Server = {
  done: boolean;
  branches: string[];
  failNext: boolean;
  branchRequests: number;
};

// /api/v1/dashboard answers the flag from `server.done`; /api/v1/main-branches
// answers `server.branches` and counts its requests. The layout asks again
// every 3 s while the flag is false, so a flip shows up without a reload.
async function serve(page: Page, server: Server) {
  await page.route('**/api/v1/dashboard/stream*', (route) => route.abort());
  await page.route('**/api/v1/dashboard*', (route: Route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify(
        dashboardBody({
          generatedAt: new Date().toISOString(),
          readIntervalSeconds: 1,
          forges: [forgeHealth('github')],
          pullRequests: [],
          issues: [],
          repos: [],
          hiddenDrafts: 0,
          firstRefreshDone: server.done,
          ...countFields(navCountsFor([], 0)),
        }),
      ),
    }),
  );
  await page.route('**/api/v1/main-branches', (route: Route) => {
    server.branchRequests++;
    if (server.failNext) {
      server.failNext = false;
      return route.fulfill({
        status: 500,
        contentType: 'application/json',
        body: '{"error":"boom"}',
      });
    }
    return route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify(list(server.branches)),
    });
  });
}

// Loads the page and waits until it has both answers from before the first
// refresh: its empty list and the false flag. The skeleton alone says neither,
// as the show delay draws it before any answer.
async function loadWhileRefreshing(page: Page, server: Server) {
  const flag = page.waitForResponse('**/api/v1/dashboard');
  await page.goto('/');
  await flag;
  await expect.poll(() => server.branchRequests).toBe(1);
  await expect(page.locator('.list-region[aria-busy="true"]')).toBeVisible();
}

const rows = (page: Page) => page.locator('[data-testid="main-branch-row"]');
const empty = (page: Page) => page.locator('[data-testid="no-repos"]');

// The layout re-reads the flag when the tab is shown again, which spares the
// test the 30 s poll once the flag is true. The page also reads its list once
// when a tab is shown (#6434), so each call adds one request of its own to
// `branchRequests`, apart from any the flag causes.
const askForFlag = (page: Page) =>
  page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));

test.describe('Branches refetches when the first refresh finishes (#1729)', () => {
  test('shows the rows as soon as the flag turns true, without waiting for the poll', async ({
    page,
  }) => {
    const server: Server = {
      done: false,
      branches: [],
      failNext: false,
      branchRequests: 0,
    };
    await serve(page, server);
    await loadWhileRefreshing(page, server);
    await expect(empty(page)).toHaveCount(0);

    server.branches = ['acme/one', 'acme/two'];
    server.done = true;

    await expect(rows(page)).toHaveCount(2);
    await expect(empty(page)).toHaveCount(0);
    expect(server.branchRequests).toBe(2);
  });

  test('a flag that is already true on load adds no extra request', async ({
    page,
  }) => {
    const server: Server = {
      done: true,
      branches: ['acme/one'],
      failNext: false,
      branchRequests: 0,
    };
    await serve(page, server);
    const settled = page.waitForResponse('**/api/v1/dashboard');
    await page.goto('/');
    await settled;
    await expect(rows(page)).toHaveCount(1);
    await askForFlag(page);
    await page.waitForResponse('**/api/v1/dashboard');
    // One read for the tab shown again, none for the flag, which stayed true.
    await expect.poll(() => server.branchRequests).toBe(2);
  });

  test('each flip refetches once, a second restart included', async ({
    page,
  }) => {
    const server: Server = {
      done: false,
      branches: [],
      failNext: false,
      branchRequests: 0,
    };
    await serve(page, server);
    await loadWhileRefreshing(page, server);
    server.branches = ['acme/one'];
    server.done = true;
    await expect(rows(page)).toHaveCount(1);
    expect(server.branchRequests).toBe(2);

    server.done = false;
    await askForFlag(page);
    await expect(page.locator('.list-region[aria-busy="true"]')).toBeVisible();
    // The read for the tab shown again, before the flag flips.
    await expect.poll(() => server.branchRequests).toBe(3);
    server.branches = ['acme/one', 'acme/two'];
    server.done = true;
    await expect(rows(page)).toHaveCount(2);
    expect(server.branchRequests).toBe(4);
  });

  test('a failed refetch keeps the previous rows', async ({ page }) => {
    const server: Server = {
      done: true,
      branches: ['acme/one'],
      failNext: false,
      branchRequests: 0,
    };
    await serve(page, server);
    await page.goto('/');
    await expect(rows(page)).toHaveCount(1);

    server.done = false;
    await askForFlag(page);
    await expect(page.locator('.list-region[aria-busy="true"]')).toBeVisible();
    // The read for the tab shown again, before the failing one.
    await expect.poll(() => server.branchRequests).toBe(2);
    server.failNext = true;
    server.done = true;
    await expect.poll(() => server.branchRequests).toBe(3);
    await expect(rows(page)).toHaveCount(1);
    await expect(page.getByRole('alert')).toHaveCount(0);
  });
});
