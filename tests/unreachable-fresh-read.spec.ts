import { expect, type Page, type Route } from '@playwright/test';
import { dashboardBody } from './dashboard-body-helper';
import { forgeHealth } from './forge-health-helper';
import { navCountsFor } from './nav-counts-helper';
import { test } from './server-fixture';

// #6823: a forge whose freshest read is just before its snapshot is not called
// unreachable, by the banner or by the live region. Why a browser: the banner
// reads the store's marked forges while the live region reads what the page
// builds from the raw snapshot, and no lower layer covers that wiring (the unit
// tests feed each already marked). The incident's shape: a failed full refresh
// kinded unreachable, the complete read equal to the freshest, 20s old.

async function open(page: Page, freshestReadAt: boolean) {
  const generatedAt = new Date();
  const read = new Date(generatedAt.getTime() - 20_000).toISOString();
  const github = forgeHealth('github', {
    reachable: false,
    errorKind: 'unreachable',
    staleSince: read,
    ...(freshestReadAt ? { freshestReadAt: read } : {}),
  });
  const forges = [github, forgeHealth('forgejo')];
  const counts = navCountsFor([], 0);
  const branches = {
    generatedAt: generatedAt.toISOString(),
    forges,
    branches: [],
  };
  await page.route('**/api/v1/dashboard/stream*', (route: Route) =>
    route.abort(),
  );
  await page.route('**/api/v1/dashboard*', (route: Route) =>
    route.fulfill({
      json: dashboardBody({
        generatedAt: generatedAt.toISOString(),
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
    }),
  );
  await page.goto('/pull-requests.html');
}

test.describe('a read just before the snapshot (#6823)', () => {
  test('the banner and the live region both say the full refresh failed', async ({
    page,
  }) => {
    await open(page, true);

    await expect(page.locator('#unreachable-banner')).toContainText(
      /^\s*GitHub's last full refresh failed\./,
    );
    await expect(page.locator('#forge-health-live')).toContainText(
      'GitHub full refresh failed',
    );
    await expect(page.locator('#forge-health-live')).not.toContainText(
      'unreachable',
    );
  });

  test('with no read since, both still say unreachable', async ({ page }) => {
    await open(page, false);

    await expect(page.locator('#unreachable-banner')).toContainText(
      /^\s*GitHub is unreachable\./,
    );
    await expect(page.locator('#forge-health-live')).toContainText(
      'GitHub unreachable',
    );
  });
});
