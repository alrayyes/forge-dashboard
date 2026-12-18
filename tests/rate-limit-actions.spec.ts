import { expect, type Page } from '@playwright/test';
import { dashboardBody } from './dashboard-body-helper';
import { forgeHealth, openForgeStatus } from './forge-health-helper';
import { test } from './server-fixture';

// A rate limit is a "wait until" condition, not a transient fault: the
// forge says when it resets, so the blocked actions are greyed out with
// that time, carry no Retry button, and come back by themselves.
// https://github.com/alrayyes/forge-dashboard/issues/732

interface RateLimit {
  limit: number;
  remaining: number;
  resetsAt: string;
}

function makePR(overrides: Record<string, unknown> = {}) {
  return {
    forge: 'github',
    repo: 'alrayyes/forge-dashboard',
    number: 42,
    title: 'A pull request',
    url: 'https://example.com/42',
    author: 'claude',
    draft: false,
    ci: 'success',
    labels: [],
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
    mergeStatus: 'mergeable',
    behind: true,
    ...overrides,
  };
}

async function mockDashboard(
  page: Page,
  restBudget?: RateLimit,
  prs: Record<string, unknown>[] = [makePR()],
) {
  const body = () =>
    JSON.stringify(
      dashboardBody({
        generatedAt: new Date().toISOString(),
        forges: [forgeHealth('github', { restBudget })],
        pullRequests: prs,
        issues: [],
      }),
    );
  await page.route('**/api/v1/dashboard*', (route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: body(),
    }),
  );
}

const exhausted = (inMs = 12 * 60 * 1000): RateLimit => ({
  limit: 5000,
  remaining: 0,
  resetsAt: new Date(Date.now() + inMs).toISOString(),
});

const firstRow = (page: Page) => page.locator('#pr-rows .row').first();

test.describe('rate-limited actions (#732)', () => {
  test.beforeEach(async ({ page }) => {
    // The live stream would push the server's own, newer snapshot over the
    // mock, and the page drops the older one as stale.
    await page.route('**/api/v1/dashboard/stream*', (route) => route.abort());
  });

  test('grouped by repo, the reset time is stated once in the banner, not under each group', async ({
    page,
  }) => {
    await mockDashboard(page, exhausted(), [
      makePR({ number: 1 }),
      makePR({ number: 2, repo: 'alrayyes/other' }),
    ]);
    await page.goto('/pull-requests.html');
    await page.locator('#shared-group-select').selectOption('repo');

    await expect(page.locator('#pr-rows .group-rate-limit')).toHaveCount(0);
    // One status for the forge, not one per group.
    await expect(
      (await openForgeStatus(page)).getByRole('heading', { level: 3 }),
    ).toHaveCount(1);
  });
});
