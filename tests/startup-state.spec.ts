import AxeBuilder from '@axe-core/playwright';
import { expect, type Route } from '@playwright/test';
import { dashboardBody } from './dashboard-body-helper';
import { type Forge as ForgeName, forgeHealth } from './forge-health-helper';
import { test } from './server-fixture';

// After a restart the page shows the last run's rows before any forge has been
// asked. That start-up gap must read as "starting up", never as a forge outage;
// a fetch that really failed still reads as unreachable.

const savedAt = () => new Date(Date.now() - 5 * 60_000).toISOString();

type Forge = Record<string, unknown>;
const starting = (forge: ForgeName): Forge =>
  forgeHealth(forge, {
    reachable: false,
    starting: true,
    cause: 'starting',
    staleSince: savedAt(),
  });
const outage = (forge: ForgeName): Forge =>
  forgeHealth(forge, {
    reachable: false,
    errorKind: 'unreachable',
    error: 'dial tcp: i/o timeout',
    staleSince: savedAt(),
  });
const up = (forge: ForgeName): Forge => forgeHealth(forge);

async function serve(
  page: import('@playwright/test').Page,
  state: { forges: Forge[] },
) {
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
          readIntervalSeconds: 1,
          forges: state.forges,
          pullRequests: [],
          issues: [],
          repos: [],
          hiddenDrafts: 0,
          firstRefreshDone: true,
        }),
      ),
    }),
  );
}

test.describe('start-up state', () => {
  test('restored forges read as starting up, not unreachable', async ({
    page,
  }) => {
    await serve(page, { forges: [starting('github'), starting('forgejo')] });
    await page.goto('/pull-requests.html');

    const chips = page.locator('#forge-health .forge-health');
    await expect(chips.first()).toContainText('starting up');
    await expect(chips).toHaveCount(2);
    await expect(page.locator('#forge-health')).toContainText(
      'Starting up, showing data from',
    );
    await expect(page.locator('#forge-health')).not.toContainText(
      'unreachable',
    );
    await expect(page.locator('#unreachable-banner')).toHaveCount(0);
    await expect(page.locator('#forge-health .unreachable')).toHaveCount(0);

    const axe = await new AxeBuilder({ page })
      .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
      .analyze();
    expect(axe.violations).toEqual([]);
  });

  test('the first answer replaces the notice with the real reachability', async ({
    page,
  }) => {
    const state = { forges: [starting('github'), starting('forgejo')] };
    await serve(page, state);
    await page.goto('/pull-requests.html');
    await expect(page.locator('#forge-health')).toContainText('starting up');

    state.forges = [up('github'), outage('forgejo')];
    // A reachable forge draws no chip; the live region still says so.
    await expect(page.locator('#forge-health-live')).toContainText(
      'GitHub reachable',
    );
    await expect(page.locator('#forge-health')).not.toContainText(
      'GitHub reachable',
    );
    await expect(page.locator('#unreachable-banner')).toContainText(
      'Forgejo is unreachable',
    );
    await expect(page.locator('#forge-health')).not.toContainText(
      'Forgejo unreachable',
    );
    await expect(page.locator('#forge-health')).not.toContainText(
      'Starting up',
    );
    await expect(page.locator('#unreachable-banner')).toBeVisible();
  });

  test('the starting dot does not pulse', async ({ page }) => {
    await serve(page, { forges: [starting('github')] });
    await page.goto('/pull-requests.html');
    const dot = page.locator('#forge-health .forge-health.starting .pulse-dot');
    await expect(dot).toHaveCSS('animation-name', 'none');
    await expect(dot).toHaveCSS('box-shadow', 'none');
  });
});
