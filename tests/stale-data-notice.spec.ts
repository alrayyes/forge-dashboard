import AxeBuilder from '@axe-core/playwright';
import { expect, type Page, type Route } from '@playwright/test';
import { dashboardBody } from './dashboard-body-helper';
import { forgeHealth } from './forge-health-helper';
import { rateLimit } from './rate-limit-mock';
import { test } from './server-fixture';

// #933: a forge that failed its last refresh keeps its rows (backend #922) and
// says when they are from, in plain text next to the forge.

async function open(page: Page, health: Record<string, unknown>) {
  await page.route('**/api/v1/dashboard/stream*', (route: Route) =>
    route.abort(),
  );
  await page.route('**/api/v1/dashboard*', (route: Route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify(
        dashboardBody({
          generatedAt: new Date().toISOString(),
          forges: [forgeHealth('github', { repoCount: 1, ...health })],
          pullRequests: [],
          issues: [],
          repos: [],
          hiddenDrafts: 0,
        }),
      ),
    }),
  );
  await page.goto('/pull-requests.html');
}

const MINUTES_AGO = (n: number) =>
  new Date(Date.now() - n * 60_000).toISOString();

test.describe('stale data notice (#933)', () => {
  test('an unreachable forge with staleSince says how old its data is, in the banner', async ({
    page,
  }) => {
    await open(page, {
      reachable: false,
      errorKind: 'unreachable',
      error: 'dial tcp: timeout',
      staleSince: MINUTES_AGO(3),
    });
    // The banner says it once; the chip line does not repeat it (#3719).
    await expect(page.locator('#unreachable-banner')).toContainText(
      /Showing data from .*, 3m ago\./,
    );
    await expect(page.locator('#forge-health')).not.toContainText(
      'Showing data',
    );
  });

  test('a rate-limited forge says it too', async ({ page }) => {
    await open(page, {
      reachable: false,
      errorKind: 'rate_limited',
      error: 'rate limited',
      restBudget: rateLimit(
        5000,
        0,
        new Date(Date.now() + 600_000).toISOString(),
      ),
      staleSince: MINUTES_AGO(12),
    });
    await expect(page.locator('#forge-health')).toContainText(
      'Showing data from 12m ago',
    );
  });

  test('no staleSince, no notice', async ({ page }) => {
    await open(page, { reachable: true });
    await expect(page.locator('#forge-health-live')).toContainText('reachable');
    await expect(page.locator('#forge-health')).not.toContainText(
      'Showing data',
    );
  });

  test('on a phone it is plain text and axe finds nothing', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 375, height: 800 });
    await open(page, {
      reachable: false,
      errorKind: 'unreachable',
      error: 'dial tcp: timeout',
      staleSince: MINUTES_AGO(3),
    });
    await expect(page.locator('#unreachable-banner')).toContainText(
      /Showing data from .*, 3m ago\./,
    );
    const results = await new AxeBuilder({ page })
      .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
      .analyze();
    expect(results.violations).toEqual([]);
  });
});
