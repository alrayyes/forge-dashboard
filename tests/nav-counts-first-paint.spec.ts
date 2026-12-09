import AxeBuilder from '@axe-core/playwright';
import { expect, type Page, type Route } from '@playwright/test';
import { fullDashboard } from './server-fields-helper';
import { test } from './server-fixture';

// Every header and tab link is a full page load, so the counts start empty on
// each page. The last known ones are kept in the tab and drawn at once, and the
// first answer replaces them: the pills never blank between pages.

function makePR(number: number) {
  return {
    forge: 'github',
    repo: 'alrayyes/forge-dashboard',
    number,
    title: `Pull request ${number}`,
    url: `https://example.com/${number}`,
    author: 'ryankes',
    draft: false,
    ci: 'success',
    labels: [],
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
    mergeStatus: 'mergeable',
    behind: false,
    kind: 'regular',
  };
}

// The answer to the dashboard read, held back by `delayMs` so the page is
// looked at in the time before the first snapshot lands.
async function mockDashboard(page: Page, state: { delayMs: number }) {
  const prs = [makePR(1), makePR(2), makePR(3)];
  await page.route(
    /\/api\/v1\/dashboard(\/refresh)?(\?.*)?$/,
    async (route: Route) => {
      await new Promise((r) => setTimeout(r, state.delayMs));
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify(fullDashboard(prs)),
      });
    },
  );
}

const pullsLink = (page: Page) =>
  page.locator('header nav a[href="/pull-requests.html"]');

// The pill as drawn before any snapshot of this page has landed: the answer is
// held back for four seconds, and the placeholder dash only shows after 200 ms.
async function expectNumberNotDash(page: Page, startedAt: number) {
  await page.waitForLoadState('domcontentloaded');
  await expect(pullsLink(page)).toContainText('3');
  // Seen well inside the held-back answer, so these are the kept numbers.
  expect(Date.now() - startedAt).toBeLessThan(3_000);
  await page.waitForTimeout(400);
  await expect(pullsLink(page)).toContainText('3');
  expect(Date.now() - startedAt).toBeLessThan(3_500);
  await expect(page.locator('header .nav-pending')).toHaveCount(0);
}

test('the pills keep their numbers while the next page waits for its first answer', async ({
  page,
}) => {
  const state = { delayMs: 0 };
  await mockDashboard(page, state);
  await page.goto('/pull-requests.html');
  await expect(pullsLink(page)).toContainText('3');

  state.delayMs = 4_000;
  let startedAt = Date.now();
  await page.locator('header nav a[href="/"]').click();
  await expectNumberNotDash(page, startedAt);

  startedAt = Date.now();
  await page.goto('/disclaimer.html');
  await expectNumberNotDash(page, startedAt);

  startedAt = Date.now();
  await page.goto('/pull-requests.html');
  await expectNumberNotDash(page, startedAt);
});

test('the kept numbers give way to the first answer', async ({ page }) => {
  const state = { delayMs: 0 };
  await mockDashboard(page, state);
  await page.goto('/pull-requests.html');
  await expect(pullsLink(page)).toContainText('3');
  await page.evaluate(() => {
    const kept = JSON.parse(
      sessionStorage.getItem('forge-dashboard.nav-counts') ?? '{}',
    );
    kept.pullRequests.total = 99;
    sessionStorage.setItem('forge-dashboard.nav-counts', JSON.stringify(kept));
  });
  state.delayMs = 1_000;
  await page.goto('/disclaimer.html');
  await expect(pullsLink(page)).toContainText('99');
  await expect(pullsLink(page)).toContainText('3');
  await expect(pullsLink(page)).not.toContainText('99');
});

test('the view transition leaves the page accessible and the layout alone', async ({
  page,
}) => {
  await mockDashboard(page, { delayMs: 0 });
  await page.goto('/pull-requests.html');
  await expect(pullsLink(page)).toContainText('3');
  const box = await page.locator('header').boundingBox();
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.reload();
  await expect(pullsLink(page)).toContainText('3');
  expect(await page.locator('header').boundingBox()).toEqual(box);
  expect(
    (
      await new AxeBuilder({ page })
        .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
        .analyze()
    ).violations,
  ).toEqual([]);
});

test.describe('signed out', () => {
  test.beforeEach(async ({ context }) => {
    await context.clearCookies();
  });

  test('a kept count is not shown to a visitor with no session', async ({
    page,
  }) => {
    await page.addInitScript(() => {
      const c = (total: number) => ({ total, failed: 0 });
      sessionStorage.setItem(
        'forge-dashboard.nav-counts',
        JSON.stringify({
          branches: c(4),
          pullRequests: c(3),
          issues: c(5),
          releases: c(1),
          bots: c(2),
        }),
      );
    });
    await page.goto('/disclaimer.html');
    await expect(page.getByRole('heading', { level: 1 }).first()).toBeVisible();
    await expect(pullsLink(page)).toHaveCount(0);
    expect(
      await page.evaluate(() =>
        sessionStorage.getItem('forge-dashboard.nav-counts'),
      ),
    ).toBeNull();
  });
});
