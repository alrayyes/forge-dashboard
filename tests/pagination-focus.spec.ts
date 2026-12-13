import type { Page, Route } from '@playwright/test';
import { expect } from '@playwright/test';
import { dashboardBody } from './dashboard-body-helper';
import { forgeHealth } from './forge-health-helper';
import { countFields, navCountsFor } from './nav-counts-helper';
import { test } from './server-fixture';

// Where focus goes as a person pages is the pager's own, and is covered by
// web/src/lib/features/rows/list-pager.component.ts (#3290). The page size
// select is the board's, so it stays here.

const now = new Date().toISOString();

const prs = Array.from({ length: 60 }, (_, i) => ({
  forge: 'forgejo',
  repo: 'alrayyes/dotfiles',
  number: i + 1,
  title: `Pull request ${i + 1}`,
  url: `https://example.com/pulls/${i + 1}`,
  author: 'ryankes',
  draft: false,
  ci: 'success',
  labels: [],
  createdAt: now,
  updatedAt: now,
  mergeStatus: 'mergeable',
  behind: false,
  kind: 'regular',
}));

const issues = Array.from({ length: 60 }, (_, i) => ({
  forge: 'github',
  repo: 'alrayyes/forge-dashboard',
  number: i + 1,
  title: `Issue ${i + 1}`,
  url: `https://example.com/issues/${i + 1}`,
  author: 'alrayyes',
  labels: [],
  createdAt: now,
  updatedAt: now,
}));

async function mock(page: Page) {
  await page.route('**/api/v1/dashboard/stream*', (r) => r.abort());
  await page.route('**/api/v1/dashboard*', (route: Route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify(
        dashboardBody({
          generatedAt: new Date().toISOString(),
          forges: [forgeHealth('forgejo')],
          pullRequests: prs,
          issues,
          openIssueCount: issues.length,
          ...countFields(navCountsFor(prs, issues.length)),
        }),
      ),
    }),
  );
}

const boards = [
  { name: 'pull requests', path: '/pull-requests.html', prefix: 'pr' },
  { name: 'issues', path: '/issues.html', prefix: 'issue' },
];

// #3400: a size that fits every row on one page used to hide the whole pager,
// select included, so focus fell to BODY and the person couldn't go back.
for (const b of boards) {
  test(`${b.name} page size select stays visible and focused on one page`, async ({
    page,
  }) => {
    await mock(page);
    await page.goto(b.path);
    const buttons = page.locator(
      `#${b.prefix}-pagination-pages .pagination-page`,
    );
    await expect(buttons).toHaveCount(3);

    const size = page.locator(`#${b.prefix}-page-size`);
    await size.focus();
    await size.selectOption('100');
    await expect(size).toBeVisible();
    await expect(buttons).toHaveCount(0);
    await expect(size).toBeFocused();

    await size.selectOption('25');
    await expect(buttons).toHaveCount(3);
    await expect(size).toBeFocused();
  });
}
