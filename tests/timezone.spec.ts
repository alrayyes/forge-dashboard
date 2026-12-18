import { expect, type Page, type Route } from '@playwright/test';
import { dashboardBody } from './dashboard-body-helper';
import { forgeHealth } from './forge-health-helper';
import { rateLimit } from './rate-limit-mock';
import { test } from './server-fixture';

// Times show in one zone, with its name, everywhere (#996). The zone is the
// saved setting when there is one, otherwise the browser's own. Browsers
// that report UTC to every page (Firefox's resistFingerprinting, Tor
// Browser) are why there is a setting at all.
// https://github.com/alrayyes/forge-dashboard/issues/996
//
// Intl names a zone by the viewer's locale: en-GB writes Europe/Amsterdam as
// "CEST", en-US as "GMT+2". Every test pins the locale, so the labels
// asserted here are the ones that locale produces.

const NOW = new Date('2026-10-05T10:00:00Z');
const TODAY_RESET = '2026-10-05T12:00:00Z';

function mockExhausted(page: Page, resetsAt: string) {
  return page.route('**/api/v1/dashboard*', (route: Route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify(
        dashboardBody({
          generatedAt: NOW.toISOString(),
          forges: [
            forgeHealth('github', {
              restBudget: rateLimit(5000, 0, resetsAt),
            }),
          ],
          pullRequests: [],
          issues: [],
        }),
      ),
    }),
  );
}

async function showResetOnDashboard(page: Page, resetsAt: string) {
  await page.clock.setFixedTime(NOW);
  await mockExhausted(page, resetsAt);
  // The page opens the dashboard stream once its first read answers, and the
  // real server sends the board it has, which has no forge, as a whole
  // snapshot. That replaces the mocked one and empties the header, as soon as
  // the server has one to send (a save just made can bring it). Without a
  // stream, only the mocked read draws.
  await page.route('**/api/v1/dashboard/stream*', (route: Route) =>
    route.abort(),
  );
  await page.goto('/pull-requests.html');
}

const header = (page: Page) => page.locator('#forge-health');

// What moved below the browser: the zone's naming and fallbacks (time-zone.test.ts),
// the control's options, save, refusal and preview (DisplaySection.component.ts), and the
// header's time (RateLimitGauge.component.ts). What stays here is the real settings round
// trip: a save the server keeps across a reload, and the dashboard header drawing it.
test.describe('the saved time zone survives a reload (#996)', () => {
  test.use({ locale: 'en-GB', timezoneId: 'Europe/Amsterdam' });

  // The preview shows the current time, so without a fixed clock this spec
  // asserts CEST only while Amsterdam is in summer time.
  test.beforeEach(async ({ page }) => {
    await page.clock.setFixedTime(NOW);
  });

  test('saves at once, previews the zone, and the dashboard picks it up', async ({
    page,
  }) => {
    await page.goto('/settings.html#display');
    const preview = page.locator('#timezone-preview');
    await expect(preview).toContainText('CEST');

    // A slow server, as on a loaded runner: the reply lands a second late.
    // A reload before it lands aborts the PUT and nothing is saved.
    await page.route('**/api/v1/settings/timezone', async (route: Route) => {
      if (route.request().method() === 'PUT') {
        await new Promise((resolve) => setTimeout(resolve, 1000));
      }
      await route.continue();
    });

    const saved = page.waitForResponse(
      (res) =>
        res.url().includes('/api/v1/settings/timezone') &&
        res.request().method() === 'PUT',
    );
    await page.getByLabel('Time zone').selectOption('UTC');
    const res = await saved;
    expect(res.ok()).toBe(true);
    expect(res.request().postDataJSON()).toEqual({ timezone: 'UTC' });
    await expect(preview).toContainText(/\d{2}:\d{2} UTC/);
    await expect(page.locator('#timezone-status')).toHaveText('Saved.');

    // The reload is the point: it proves the saved zone survives one.
    await page.reload();
    await expect(page.getByLabel('Time zone')).toHaveValue('UTC');

    await showResetOnDashboard(page, TODAY_RESET);
    await expect(header(page)).toContainText('resets 12:00 UTC');
  });
});
