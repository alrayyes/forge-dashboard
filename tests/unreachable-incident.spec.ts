import AxeBuilder from '@axe-core/playwright';
import { expect, type Page, type Route } from '@playwright/test';
import { dashboardBody } from './dashboard-body-helper';
import { forgeHealth } from './forge-health-helper';
import { test } from './server-fixture';

// #3633: when GitHub is unreachable and its own status page reports an
// incident, the banner says so in a second sentence. Nothing extra otherwise.

const status = {
  indicator: 'minor',
  incidents: ['Degraded performance'],
  components: ['Pull Requests'],
};

const github = (providerStatus?: unknown) =>
  forgeHealth('github', {
    reachable: false,
    errorKind: 'unreachable',
    error: 'dial tcp: i/o timeout',
    staleSince: new Date(Date.now() - 3 * 3600_000).toISOString(),
    ...(providerStatus ? { providerStatus } : {}),
  });
const forgejo = forgeHealth('forgejo');

const failing = (failure?: unknown) =>
  forgeHealth('github', {
    reachable: false,
    errorKind: 'unreachable',
    error: 'dial tcp: i/o timeout',
    staleSince: new Date(Date.now() - 3 * 3600_000).toISOString(),
    ...(failure ? { failure } : {}),
  });

async function open(page: Page, forges: unknown[]) {
  await page.route('**/api/v1/dashboard*', (route: Route) => {
    if (route.request().url().includes('/stream')) return route.abort();
    return route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify(
        dashboardBody({
          generatedAt: new Date().toISOString(),
          forges,
          pullRequests: [],
          issues: [],
        }),
      ),
    });
  });
  await page.goto('/pull-requests.html');
}

// One test loops every width in both themes: the banner is the same code in
// each, so six tests only paid for six page loads.
test('incident: second sentence in the one banner, axe clean, in light and dark at 360, 390 and 1280px', async ({
  page,
}) => {
  for (const width of [360, 390, 1280]) {
    for (const scheme of ['light', 'dark'] as const) {
      const where = `${width}px, ${scheme}`;
      await page.setViewportSize({ width, height: 800 });
      await page.emulateMedia({ colorScheme: scheme });
      await open(page, [github(status), forgejo]);

      const banner = page.locator('#unreachable-banner');
      await expect(page.locator('.unreachable-banner'), where).toHaveCount(1);
      await expect(banner, where).toHaveText(
        /^GitHub is unreachable\. Showing data from .+, 3h ago\. Retrying automatically\. GitHub reports an incident: Degraded performance\. Affects: Pull Requests\.\s*GitHub status\s*Retry\s*Copy error details\s*$/,
      );
      // The incident is on its own line under the first sentence.
      const incident = banner.locator('.unreachable-banner-incident');
      const first = await banner.locator('strong').boundingBox();
      const second = await incident.boundingBox();
      expect(second?.y ?? 0, where).toBeGreaterThan(
        (first?.y ?? 0) + (first?.height ?? 0) - 1,
      );

      const overflow = await page.evaluate(
        () =>
          document.documentElement.scrollWidth -
          document.documentElement.clientWidth,
      );
      expect(overflow, where).toBeLessThanOrEqual(0);

      const results = await new AxeBuilder({ page })
        .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
        .analyze();
      expect(results.violations, where).toEqual([]);
    }
  }
});

test('no incident reported: the banner is the same as before', async ({
  page,
}) => {
  await open(page, [github({ indicator: 'none' }), forgejo]);

  const banner = page.locator('#unreachable-banner');
  await expect(banner).toHaveText(
    /^GitHub is unreachable\. Showing data from .+, 3h ago\. Retrying automatically\.\s*GitHub status\s*Retry\s*Copy error details\s*$/,
  );
  await expect(banner).not.toContainText('incident');
});

test('no status answer at all: the banner is the same as before', async ({
  page,
}) => {
  await open(page, [github(), forgejo]);

  await expect(page.locator('#unreachable-banner')).not.toContainText(
    'reports',
  );
});

test('details open from the keyboard, say what happened, and stay open and focused through the redraw', async ({
  page,
}) => {
  const failure = {
    path: 'error',
    request: 'querying',
    fault: 'dns',
    at: new Date(Date.now() - 60_000).toISOString(),
    consecutive: 3,
    lastReadAt: new Date(Date.now() - 3 * 3600_000).toISOString(),
  };
  await open(page, [failing(failure), forgeHealth('forgejo')]);

  const banner = page.locator('#unreachable-banner');
  const summary = banner.getByText('Details', { exact: true });
  await expect(summary).toBeVisible();
  await expect(banner.getByText('In a row')).toBeHidden();

  await summary.focus();
  await page.keyboard.press('Enter');
  await expect(banner.getByText('In a row')).toBeVisible();
  await expect(banner).toContainText('GitHub. The last refresh failed.');
  await expect(banner).toContainText('Asked: The repositories themselves');
  await expect(banner).toContainText('How it failed: The name did not resolve');
  await expect(banner).toContainText('In a row: 3 refreshes');
  await expect(banner).toContainText(/Recorded: .+/);
  await expect(banner).toContainText(/Rows last read: .+/);
  // It says what happened, not why.
  await expect(banner).not.toContainText(/i\/o timeout|dial tcp/);

  // The page redraws the banner every second: it stays open, focus stays.
  await page.waitForTimeout(2500);
  await expect(banner.getByText('In a row')).toBeVisible();
  await expect(summary).toBeFocused();

  const results = await new AxeBuilder({ page })
    .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
    .analyze();
  expect(results.violations).toEqual([]);

  await page.keyboard.press('Space');
  await expect(banner.getByText('In a row')).toBeHidden();
});

test('a server that sends no failure gets no details control', async ({
  page,
}) => {
  await open(page, [failing(), forgeHealth('forgejo')]);

  await expect(page.locator('#unreachable-banner')).toBeVisible();
  await expect(page.locator('.unreachable-banner-details')).toHaveCount(0);
});
