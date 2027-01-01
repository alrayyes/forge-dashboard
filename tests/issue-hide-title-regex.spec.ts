import { expect, type Page, type Route } from '@playwright/test';
import { dashboardBody } from './dashboard-body-helper';
import { forgeHealth } from './forge-health-helper';
import { test } from './server-fixture';

// #1593: "Hide titles matching (regex)" on the Issues page. This needs a real
// reload and the server's saved filter state; the rest of the checks are in
// web/src/routes/(app)/issues/issue-hide-title-regex.component.ts (#5931).
// https://github.com/alrayyes/forge-dashboard/issues/1593

function issue(number: number, overrides: Record<string, unknown> = {}) {
  return {
    forge: 'github',
    repo: 'alrayyes/app',
    number,
    title: `Issue ${number}`,
    url: `https://example.com/issues/${number}`,
    author: 'ryan',
    labels: [{ name: 'bug', color: 'd73a4a' }],
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
    ...overrides,
  };
}

// alrayyes/reports has only reports, by "bot", labelled "report".
const ISSUES = [
  issue(1, { title: 'Fix the login page' }),
  issue(2, { title: 'Add dark mode', author: 'claude' }),
  issue(3, {
    repo: 'alrayyes/reports',
    title: 'Weekly report for week 12',
    author: 'bot',
    labels: [{ name: 'report', color: '0366d6' }],
  }),
  issue(4, {
    repo: 'alrayyes/reports',
    title: 'WEEKLY REPORT for week 13',
    author: 'bot',
    labels: [{ name: 'report', color: '0366d6' }],
  }),
  issue(5, { title: 'Please read the weekly report format' }),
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
          forges: [forgeHealth('github', { repoCount: 2 })],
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
  await expect(page.locator('#issue-rows > .row')).toHaveCount(5);
}

const input = (page: Page) =>
  page.getByRole('textbox', { name: 'Hide titles matching (regex)' });
const note = (page: Page) => page.locator('#issue-hide-title-note');
const rows = (page: Page) => page.locator('#issue-rows > .row');

test.describe('hide titles matching a pattern (#1593)', () => {
  test.beforeEach(async ({ page }) => {
    await open(page);
  });

  test('the pattern survives a reload, and Clear filters resets it', async ({
    page,
  }) => {
    await input(page).fill('^Weekly report');
    await expect(rows(page)).toHaveCount(3);

    await page.reload();
    await expect(input(page)).toHaveValue('^Weekly report');
    await expect(rows(page)).toHaveCount(3);
    await expect(note(page)).toHaveText('2 hidden by this pattern');

    await page.getByRole('button', { name: 'Clear filters' }).click();
    await expect(input(page)).toHaveValue('');
    await expect(rows(page)).toHaveCount(5);
    await expect(note(page)).toBeHidden();
  });
});
