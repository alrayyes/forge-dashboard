import AxeBuilder from '@axe-core/playwright';
import { expect, type Route } from '@playwright/test';
import { dashboardBody } from './dashboard-body-helper';
import { forgeHealth } from './forge-health-helper';
import { test } from './server-fixture';

// #4977: when the server says every forge failing together looks like this
// side's fault, the headline doesn't claim the forges are down.

const staleSince = new Date(Date.now() - 5 * 60_000).toISOString();
const down = (forge: 'github' | 'forgejo') =>
  forgeHealth(forge, {
    reachable: false,
    errorKind: 'unreachable',
    staleSince,
  });

test.describe('a shared local failure banner (#4977)', () => {
  test.beforeEach(async ({ page }) => {
    await page.route(
      /\/api\/v1\/dashboard(\/refresh|\/stream)?(\?.*)?$/,
      (route: Route) => {
        if (route.request().url().includes('/stream')) return route.abort();
        return route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify(
            dashboardBody({
              generatedAt: new Date().toISOString(),
              forges: [down('github'), down('forgejo')],
              sharedFailure: { looksLocal: true, signals: ['timeout'] },
              pullRequests: [],
              issues: [],
            }),
          ),
        });
      },
    );
  });

  test('says the forges did not answer this server, not that they are unreachable', async ({
    page,
  }) => {
    await page.goto('/pull-requests.html');

    const banner = page.locator('#unreachable-banner');
    await expect(banner).toContainText('did not answer this server');
    await expect(banner).not.toContainText('unreachable');
    await expect(banner).toContainText('looks like a problem on this side');
  });

  test(`has no axe-core violations in light and dark mode`, async ({
    page,
  }) => {
    for (const colorScheme of ['light', 'dark'] as const) {
      await test.step(`${colorScheme}`, async () => {
        await page.emulateMedia({ colorScheme });
        await page.goto('/pull-requests.html');
        await expect(page.locator('#unreachable-banner')).toBeVisible();
        const results = await new AxeBuilder({ page })
          .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
          .analyze();
        expect(results.violations).toEqual([]);
      });
    }
  });
});
