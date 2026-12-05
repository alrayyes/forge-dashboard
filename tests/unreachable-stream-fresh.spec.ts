import AxeBuilder from '@axe-core/playwright';
import { expect, type Page, type Route } from '@playwright/test';
import { dashboardBody } from './dashboard-body-helper';
import { type Forge as ForgeName, forgeHealth } from './forge-health-helper';
import { test } from './server-fixture';

// #4977: once the stream delivers a forge answering, the banner stops giving
// that forge's old age, without waiting for the next read.

const down = (forge: ForgeName, minutes: number) =>
  forgeHealth(forge, {
    reachable: false,
    errorKind: 'unreachable',
    error: 'dial tcp: i/o timeout',
    staleSince: new Date(Date.now() - minutes * 60_000).toISOString(),
  });
const up = (forge: ForgeName) => forgeHealth(forge);

const snapshot = (forges: unknown[]) =>
  dashboardBody({
    generatedAt: new Date().toISOString(),
    // Long enough that only the stream can change the page during a test.
    readIntervalSeconds: 600,
    forges,
    pullRequests: [],
    issues: [],
    openIssueCount: 0,
    repos: [],
    hiddenDrafts: 0,
    firstRefreshDone: true,
  });

// Opens the page with both forges down on the read, and holds the stream's
// answer until the returned function says what it delivers.
async function openBothDown(page: Page) {
  let deliver: (forges: unknown[]) => void = () => {};
  const delivered = new Promise<unknown[]>((resolve) => {
    deliver = resolve;
  });
  await page.route('**/api/v1/dashboard*', (route: Route) =>
    route.fulfill({
      json: snapshot([down('github', 11), down('forgejo', 2)]),
    }),
  );
  await page.route('**/api/v1/dashboard/stream*', async (route: Route) => {
    const forges = await delivered;
    await route.fulfill({
      status: 200,
      contentType: 'text/event-stream',
      body: `data: ${JSON.stringify(snapshot(forges))}\n\n`,
    });
  });
  await page.goto('/pull-requests.html');
  await expect(page.locator('#unreachable-banner')).toContainText(
    /^\s*GitHub and Forgejo are unreachable\. Showing data from .+, 11m ago\./,
  );
  return deliver;
}

async function expectAccessible(page: Page) {
  const results = await new AxeBuilder({ page })
    .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
    .analyze();
  expect(results.violations).toEqual([]);
}

test.describe('the unreachable banner and fresh stream data (#4977)', () => {
  test('one forge answering leaves only the age of the one still down', async ({
    page,
  }) => {
    const deliver = await openBothDown(page);

    deliver([up('github'), down('forgejo', 2)]);

    const banner = page.locator('#unreachable-banner');
    await expect(banner).toContainText(
      /^\s*Forgejo is unreachable\. Showing data from .+, 2m ago\./,
    );
    await expect(banner).not.toContainText('GitHub');
    await expect(banner).not.toContainText('11m ago');
    await expectAccessible(page);
  });

  test('both forges answering takes the banner and its age away', async ({
    page,
  }) => {
    const deliver = await openBothDown(page);

    deliver([up('github'), up('forgejo')]);

    await expect(page.locator('#unreachable-banner')).toHaveCount(0);
    await expect(page.getByText(/Showing data from/)).toHaveCount(0);
    await expect(page.locator('.live-control .live-status')).toHaveText('Live');
    await expectAccessible(page);
  });
});
