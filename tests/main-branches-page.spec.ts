import { expect, type Page, type Route } from '@playwright/test';
import { dashboardBody } from './dashboard-body-helper';
import { createFirstRefreshGate, twoFrames } from './first-refresh-gate-helper';
import { forgeHealth } from './forge-health-helper';
import { mainBranchesBody } from './main-branches-body-helper';
import { test } from './server-fixture';

// #1224: one page with the CI status of every tracked repo's default branch,
// read from GET /api/v1/main-branches (api/openapi.yaml: MainBranches).
//
// Only what needs the app layout or sign-in is here. The page itself is tested
// in web/src/routes/(app)/branches-page.component.ts (#5931).

// The nav carries no rows of its own, so an empty answer is enough.
const noBranches = () =>
  mainBranchesBody({
    generatedAt: new Date().toISOString(),
    forges: [forgeHealth('github'), forgeHealth('forgejo')],
    counts: {
      failed: 0,
      passed: 0,
      running: 0,
      cancelled: 0,
      awaitingApproval: 0,
      unknown: 0,
      none: 0,
      total: 0,
    },
    branches: [],
  });

async function mock(page: Page, body: unknown) {
  await page.route('**/api/v1/dashboard/stream*', (route) => route.abort());
  // The list answer waits for the dashboard read of its document, so the page
  // never draws rows, swaps them for the first-refresh skeleton and draws
  // them again under a click (tests/first-refresh-gate-helper.ts).
  const gate = createFirstRefreshGate();
  page.on('request', (r) => {
    if (r.isNavigationRequest() && r.frame() === page.mainFrame())
      gate.newDocument();
  });
  // `*` so a query string still matches; the stream has its own route above.
  await page.route('**/api/v1/dashboard*', async (route: Route) => {
    await gate.trackDashboard(() =>
      route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify(
          dashboardBody({
            generatedAt: new Date().toISOString(),
            readIntervalSeconds: 60,
            forges: [forgeHealth('github'), forgeHealth('forgejo')],
            pullRequests: [],
            issues: [],
            repos: [],
            hiddenDrafts: 0,
            firstRefreshDone: true,
          }),
        ),
      }),
    );
  });
  await page.route('**/api/v1/main-branches', async (route: Route) => {
    await gate.wait();
    await twoFrames(page);
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify(body),
    });
  });
}

test.describe('Main branches page (#1224, #1279)', () => {
  test('the nav links to it, first, in the header and the phone tab bar', async ({
    page,
  }) => {
    await mock(page, noBranches());
    // The assertions below pass on the prerendered nav, before the page has
    // asked for the dashboard. Without this wait the test can end first and
    // the mock check never sees the stand-in (#9027).
    const dashboardAnswered = page.waitForResponse('**/api/v1/dashboard');
    await page.goto('/');
    await dashboardAnswered;
    const header = page.locator('.app-nav a[href="/"]');
    await expect(header).toHaveAttribute('aria-label', 'Branches');
    await expect(header).toHaveAttribute('aria-current', 'page');

    await page.setViewportSize({ width: 390, height: 844 });
    const tab = page.locator('.bottom-nav a[href="/"]');
    await expect(tab).toBeVisible();
    await expect(tab).toHaveAttribute('aria-current', 'page');
    // Every tab still fits inside the bar.
    const tabs = page.locator('.bottom-nav a');
    for (let i = 0; i < (await tabs.count()); i++) {
      await expect
        .poll(async () => (await tabs.nth(i).boundingBox())?.x ?? -1, {
          message: `tab ${i} starts inside the bar`,
        })
        .toBeGreaterThanOrEqual(0);
      await expect
        .poll(
          async () => {
            const bar = await page.locator('.bottom-nav').boundingBox();
            const box = await tabs.nth(i).boundingBox();
            return (
              (box?.x ?? 999) + (box?.width ?? 999) - ((bar?.width ?? 0) + 0.5)
            );
          },
          { message: `tab ${i} ends inside the bar` },
        )
        .toBeLessThanOrEqual(0);
    }
  });

  test('is hidden from a signed-out visitor', async ({ browser, baseURL }) => {
    const context = await browser.newContext({ baseURL });
    const anon = await context.newPage();
    await anon.goto('/');
    await expect(anon).toHaveURL(/login\.html/);
    await context.close();
  });
});
