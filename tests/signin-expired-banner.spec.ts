import AxeBuilder from '@axe-core/playwright';
import { expect, type Route } from '@playwright/test';
import { dashboardBody } from './dashboard-body-helper';
import { forgeHealth } from './forge-health-helper';
import { navCountsFor } from './nav-counts-helper';
import { test } from './server-fixture';

// #6954: a forge whose sign-in expired gets a Sign in button on the banner. The
// wording and which cause offers it are unit tests, the button's click is a
// component test. Why a browser: only the real page has the stylesheet's
// colours and the phone's width, which axe's contrast check and the 44px target
// read, and only it wires the banner to the sign-in route.

const expired = () =>
  forgeHealth('github', {
    reachable: false,
    errorKind: 'signin_expired',
    error: 'no usable token',
    staleSince: new Date(Date.now() - 26 * 60_000).toISOString(),
  });

async function serve(page: import('@playwright/test').Page) {
  const generatedAt = new Date().toISOString();
  const forges = [expired()];
  const counts = navCountsFor([], 0);
  const branches = { generatedAt, forges, branches: [] };
  await page.route('**/api/v1/dashboard*', (route: Route) => {
    if (route.request().url().includes('/stream')) return route.abort();
    return route.fulfill({
      json: dashboardBody({
        generatedAt,
        readIntervalSeconds: 600,
        forges,
        navCounts: counts,
        countsByKind: {
          regular: counts.pullRequests,
          dependency: counts.pullRequests,
          release: counts.pullRequests,
          issues: counts.issues,
        },
        mainBranches: branches,
        mainBranchPage: branches,
        hiddenDraftsByPage: { pullRequests: 0, releases: 0, bots: 0 },
        hiddenDraftsByKind: { regular: 0, dependency: 0, release: 0 },
        autoMerged: [],
        queuedActions: [],
        recentlyStarted: false,
        hideDependencyDashboard: false,
        ignoredTitlesSet: false,
        pullRequests: [],
        issues: [],
        openIssueCount: 0,
        repos: [],
        hiddenDrafts: 0,
        firstRefreshDone: true,
      }),
    });
  });
}

for (const scheme of ['light', 'dark'] as const) {
  for (const width of [390, 768, 1280]) {
    test(`the Sign in button is a 44px, accessible target at ${width}px, ${scheme}`, async ({
      page,
    }) => {
      await page.emulateMedia({ colorScheme: scheme });
      await page.setViewportSize({ width, height: 800 });
      await serve(page);
      await page.goto('/pull-requests.html');
      const banner = page.locator('#unreachable-banner');
      await expect(banner).toContainText('needs you to sign in again');
      await expect(banner.getByRole('button', { name: 'Retry' })).toHaveCount(
        0,
      );
      await expect(banner.getByRole('link')).toHaveCount(0);

      const signIn = banner.getByRole('button', { name: 'Sign in' });
      expect((await signIn.boundingBox())?.height).toBeGreaterThanOrEqual(44);
      await signIn.focus();
      await expect(signIn).toBeFocused();

      const results = await new AxeBuilder({ page })
        .include('#unreachable-banner')
        .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
        .analyze();
      expect(results.violations).toEqual([]);
    });
  }
}

test('Sign in opens the sign-in page, which leads back to this one', async ({
  page,
}) => {
  await serve(page);
  await page.route('**/login.html*', (route: Route) =>
    route.fulfill({ contentType: 'text/html', body: '<title>Sign in</title>' }),
  );
  await page.goto('/pull-requests.html');

  await page.getByRole('button', { name: 'Sign in' }).click();

  await expect(page).toHaveURL(/\/login\.html\?next=%2Fpull-requests\.html/);
});
