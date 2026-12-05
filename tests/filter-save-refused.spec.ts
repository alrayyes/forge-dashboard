import { expect, type Page, type Route } from '@playwright/test';
import { dashboardBody } from './dashboard-body-helper';
import { forgeHealth } from './forge-health-helper';
import { pickOnly, toggleLabels } from './label-filter-helper';
import { test } from './server-fixture';

// A filter save the server turns away used to vanish without a word. The page
// now says the filter was not saved, once, and does not send it again by
// itself. The saved state is on the server, so this spec registers its own.
// https://github.com/alrayyes/forge-dashboard/issues/2100

const ISSUES = [
  {
    forge: 'github',
    repo: 'acme/app',
    number: 1,
    title: 'Issue 1',
    url: 'https://example.com/issues/1',
    author: 'ryan',
    labels: [
      { name: 'bug', color: 'd73a4a' },
      { name: 'docs', color: '0366d6' },
    ],
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
  },
  // A second author and label keep both filters in the bar, which hides a
  // filter that has one choice.
  {
    forge: 'github',
    repo: 'acme/app',
    number: 2,
    title: 'Issue 2',
    url: 'https://example.com/issues/2',
    author: 'sam',
    labels: [{ name: 'docs', color: '0366d6' }],
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
  },
];

async function open(page: Page) {
  await page.route('**/api/v1/dashboard/stream*', (route: Route) =>
    route.abort(),
  );
  await page.route('**/api/v1/dashboard*', (route: Route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify(
        dashboardBody({
          generatedAt: new Date().toISOString(),
          forges: [forgeHealth('github')],
          pullRequests: [],
          issues: ISSUES,
          openIssueCount: ISSUES.length,
          repos: [],
          hiddenDrafts: 0,
        }),
      ),
    }),
  );
  await page.goto('/issues.html');
}

test('a refused filter save is reported on the page', async ({ page }) => {
  await open(page);
  await expect(page.locator('#issue-rows > .row')).toHaveCount(2);

  await page.route('**/api/v1/settings/filter-state', (route) => {
    if (route.request().method() !== 'PUT') return route.fallback();
    return route.fulfill({ status: 400, body: '{"error":"too many labels"}' });
  });

  await pickOnly(page, 'author', 'github:ryan');
  await expect(page.locator('#filter-save-refused')).toBeVisible();
  await expect(page.locator('#filter-save-refused')).toContainText('not saved');
});
