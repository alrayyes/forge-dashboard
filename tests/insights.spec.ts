import { expect, type Page, type Route } from '@playwright/test';
import { dashboardBody } from './dashboard-body-helper';
import { forgeHealth } from './forge-health-helper';
import { test } from './server-fixture';

// The charts, counts, filters, layout and axe states are component tests in
// web/src/routes/(app)/insights/insights-data.component.ts (#5931). What's left needs a real
// server: the address bar, a reload and Back, and the requests the page makes.

const item = (kind: 'pull' | 'issues') => ({
  forge: 'github',
  repo: 'alrayyes/forge-dashboard',
  number: 1,
  title: kind === 'pull' ? 'A pull request' : 'An issue',
  url: `https://github.com/alrayyes/forge-dashboard/${kind}/1`,
  author: 'someone',
  labels: [],
  createdAt: new Date().toISOString(),
  updatedAt: new Date().toISOString(),
});

function mockDashboard(page: Page) {
  return page.route('**/api/v1/dashboard*', (route: Route) =>
    route.fulfill({
      json: dashboardBody({
        generatedAt: new Date().toISOString(),
        forges: [forgeHealth('github')],
        pullRequests: [{ ...item('pull'), draft: false, ci: 'success' }],
        issues: [item('issues')],
      }),
    }),
  );
}

const showTab = (page: Page, name: string) =>
  page.getByRole('tab', { name, exact: true }).click();

test.describe('insights page', () => {
  test('a link to a tab opens it, and Back returns to the one before', async ({
    page,
  }) => {
    await mockDashboard(page);
    const selected = page.getByRole('tab', { selected: true });

    await page.goto('/insights.html');
    await expect(selected).toHaveText('Issues');
    await expect(page.locator('#rate-limit-list')).toHaveCount(0);

    await showTab(page, 'Limits');
    await expect(page).toHaveURL(/\/insights\.html#api-limits$/);
    await expect(page.locator('#rate-limit-list')).toBeVisible();

    await page.reload();
    await expect(selected).toHaveText('Limits');

    await page.goBack();
    await expect(selected).toHaveText('Issues');
    await expect(page.locator('#issue-age-chart')).toBeVisible();
  });

  test("reads its data from /api/v1/dashboard alone, next to the layout's own settings calls", async ({
    page,
  }) => {
    const apiPaths = new Set<string>();
    page.on('request', (r) => {
      const url = new URL(r.url());
      if (!url.pathname.startsWith('/api/')) return;
      // Only what the Insights page itself asks for. Signing in lands on the
      // dashboard, whose reads can land after this listener is attached
      // (#1428).
      if (new URL(r.frame().url()).pathname !== '/insights.html') return;
      apiPaths.add(url.pathname);
    });

    await page.goto('/insights.html');
    await expect(page.locator('.insights-header h1')).toHaveText('Insights');
    await expect.poll(() => apiPaths.has('/api/v1/dashboard')).toBe(true);
    await page.waitForLoadState('networkidle');
    // The shared layout reads these for every page; any other endpoint here
    // would be a second data source the charts don't declare.
    const layout = new Set([
      '/api/v1/dashboard',
      '/api/v1/auth/session',
      '/api/version',
      '/api/v1/settings/theme',
      // The header's account picture (#8450).
      '/api/v1/settings/summary',
      '/api/v1/settings/timezone',
      '/api/v1/settings/filter-state',
      // The layout's heartbeat saying the tab is visible: plumbing, not a data read.
      '/api/v1/presence',
      // The layout's first-login setup gate: plumbing, not a data read.
      '/api/v1/setup',
      // The layout's read of the Forgejo notifications behind the row marks (#8876).
      '/api/v1/forge-notifications',
      // The layout's service-status read (startup and visibility refresh): plumbing, not a data read.
      '/api/v1/status',
      // Time to close (#7420) and Time to merge (#8504) count what closed in
      // the last 90 days, which the dashboard payload holds none of (it
      // carries open ones). Their cards declare these two reads of their own.
      '/api/v1/issues/closed/compact',
      '/api/v1/pull-requests/closed/compact',
    ]);
    expect([...apiPaths].filter((p) => !layout.has(p))).toEqual([]);
  });
});
