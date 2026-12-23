import { expect, type Route } from '@playwright/test';
import { dashboardBody } from './dashboard-body-helper';
import { forgeHealth, openForgeStatus } from './forge-health-helper';
import { navCountsFor } from './nav-counts-helper';
import { test } from './server-fixture';

// #6954: a forge whose sign-in expired gets a Sign in button in the status
// details. The wording and which cause offers it are unit tests, the button's
// click is a story. Why a browser: only the real page wires the dialog to the
// sign-in route and its return address.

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
          leakedSecrets: 0,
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

test('Sign in opens the sign-in page, which leads back to this one', async ({
  page,
}) => {
  await serve(page);
  await page.route('**/login.html*', (route: Route) =>
    route.fulfill({ contentType: 'text/html', body: '<title>Sign in</title>' }),
  );
  await page.goto('/pull-requests.html');

  const dialog = await openForgeStatus(page);
  await dialog.getByRole('button', { name: 'Sign in' }).click();

  await expect(page).toHaveURL(/\/login\.html\?next=%2Fpull-requests\.html/);
});
