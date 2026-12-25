import AxeBuilder from '@axe-core/playwright';
import { expect, type Page, type Route } from '@playwright/test';
import { dashboardBody } from './dashboard-body-helper';
import { forgeHealth } from './forge-health-helper';
import { countFields, navCountsFor } from './nav-counts-helper';
import { test } from './server-fixture';

// Every signed-in test mocks /api/v1/dashboard. The signed-out one clears the
// session cookie the server fixture sets.

// #1261: the disclaimer and privacy pages are open to visitors, so
// the layout never asked them for the nav counts. A signed-in user there saw
// every link, with no numbers.

function makePR(number: number, kind: string) {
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
    kind,
  };
}

function mockDashboard(
  page: Page,
  pullRequests: unknown[],
  openIssueCount: number,
) {
  return page.route(
    /\/api\/v1\/dashboard(\/refresh)?(\?.*)?$/,
    (route: Route) =>
      route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify(
          dashboardBody({
            generatedAt: new Date().toISOString(),
            forges: [forgeHealth('github')],
            pullRequests,
            issues: [],
            openIssueCount,
            ...countFields(navCountsFor(pullRequests, openIssueCount)),
          }),
        ),
      }),
  );
}

const header = (page: Page, href: string) =>
  page.locator(`header nav a[href="${href}"]`);

for (const path of ['/disclaimer.html', '/privacy.html', '/licence.html']) {
  test.describe(path, () => {
    test('a signed-in user gets the same nav as elsewhere: empty links hidden, Releases stays', async ({
      page,
    }) => {
      await mockDashboard(page, [makePR(1, 'regular')], 0);
      await page.goto(path);

      await expect(header(page, '/pull-requests.html')).toContainText('1');
      await expect(header(page, '/issues.html')).toHaveCount(0);
      await expect(header(page, '/bots.html')).toHaveCount(0);
      // Releases stays at zero, with no number (#8066).
      await expect(header(page, '/releases.html')).toHaveCount(1);
      await expect(
        header(page, '/releases.html').locator('.nav-pills'),
      ).toHaveCount(0);
      expect(
        (
          await new AxeBuilder({ page })
            .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
            .analyze()
        ).violations,
      ).toEqual([]);
    });

    test('links with something behind them show their number', async ({
      page,
    }) => {
      await mockDashboard(
        page,
        [makePR(1, 'regular'), makePR(10, 'release')],
        3,
      );
      await page.goto(path);

      await expect(header(page, '/issues.html')).toContainText('3');
      await expect(header(page, '/releases.html')).toContainText('1');
    });
  });
}

test.describe('signed out', () => {
  test.beforeEach(async ({ context }) => {
    await context.clearCookies();
  });

  test('signed out, the disclaimer asks for no counts and still renders', async ({
    page,
  }) => {
    let asked = false;
    await page.route(/\/api\/v1\/dashboard(\/refresh)?(\?.*)?$/, (route) => {
      asked = true;
      return route.abort();
    });
    await page.goto('/disclaimer.html');

    await expect(page.getByRole('heading', { level: 1 }).first()).toBeVisible();
    expect(asked).toBe(false);
  });

  // The page is for reading, so a signed-out visitor gets the brand and
  // nothing that only leads to sign-in.
  for (const { width, height } of [
    { width: 1280, height: 800 },
    { width: 390, height: 844 },
  ]) {
    for (const path of ['/disclaimer.html', '/privacy.html', '/licence.html']) {
      test(`signed out at ${width}px, ${path} shows only the brand and no tab bar`, async ({
        page,
      }) => {
        await page.setViewportSize({ width, height });
        await page.goto(path);

        await expect(
          page.getByRole('heading', { level: 1 }).first(),
        ).toBeVisible();
        await expect(page.locator('header .brand')).toBeVisible();
        await expect(page.locator('header nav')).toHaveCount(0);
        await expect(page.locator('#account-button')).toHaveCount(0);
        await expect(page.locator('nav.bottom-nav')).toHaveCount(0);
        await expect(page.getByRole('link', { name: 'Settings' })).toHaveCount(
          0,
        );
        // No room is kept for a bar that is not there.
        const padding = await page.evaluate(() =>
          parseFloat(getComputedStyle(document.body).paddingBottom),
        );
        expect(padding).toBeLessThanOrEqual(64);
        expect(
          (
            await new AxeBuilder({ page })
              .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
              .analyze()
          ).violations,
        ).toEqual([]);
      });
    }
  }
});

test('signed in at 390px, the disclaimer keeps the tab bar and Sign out in More', async ({
  page,
}) => {
  await mockDashboard(page, [makePR(1, 'regular')], 0);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/disclaimer.html');

  await expect(page.locator('nav.bottom-nav')).toBeVisible();
  await page.getByRole('button', { name: /^More/ }).click();
  await expect(
    page.getByRole('dialog', { name: 'More' }).getByRole('button', {
      name: 'Sign out',
    }),
  ).toBeVisible();
});
