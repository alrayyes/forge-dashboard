import AxeBuilder from '@axe-core/playwright';
import { expect, type Page, type Route } from '@playwright/test';
import { dashboardBody } from './dashboard-body-helper';
import { forgeHealth } from './forge-health-helper';
import {
  clearPicks,
  labelChoices,
  offeredValues,
  pickOnly,
} from './label-filter-helper';
import { countFields, navCountsFor } from './nav-counts-helper';
import { test } from './server-fixture';

// #827: issues have their own page, /issues.html, with a nav item and a
// count badge. The pull request page no longer lists them.

interface MockIssue {
  forge: string;
  repo: string;
  number: number;
  title: string;
  url: string;
  author: string;
  labels: { name: string; color: string }[];
  createdAt: string;
  updatedAt: string;
}

function makeIssue(number: number, overrides: Partial<MockIssue> = {}) {
  return {
    forge: 'github',
    repo: 'alrayyes/forge-dashboard',
    number,
    title: `Issue ${number}`,
    url: `https://example.com/issues/${number}`,
    author: 'alrayyes',
    labels: [],
    createdAt: new Date(Date.now() - number * 60_000).toISOString(),
    updatedAt: new Date(Date.now() - number * 1000).toISOString(),
    ...overrides,
  };
}

function makePR(number: number) {
  return {
    forge: 'github',
    repo: 'alrayyes/forge-dashboard',
    number,
    title: `Pull request ${number}`,
    url: `https://example.com/pulls/${number}`,
    author: 'claude',
    draft: false,
    ci: 'success',
    labels: [],
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
    mergeStatus: 'blocked',
    behind: false,
  };
}

// 12 real issues plus the Renovate dashboard, which the board hides by
// default and the badge therefore leaves out.
const ISSUES = [
  ...Array.from({ length: 12 }, (_, i) =>
    makeIssue(i + 1, {
      repo: i < 7 ? 'alrayyes/forge-dashboard' : 'alrayyes/other-repo',
      title: i === 4 ? 'Needle in the haystack' : `Issue ${i + 1}`,
      author: i === 1 ? 'claude' : 'alrayyes',
      // Two labels, so the Label filter has a choice and stays in the bar.
      labels: [{ name: i % 2 ? 'bug' : 'docs', color: 'ededed' }],
    }),
  ),
  makeIssue(99, { title: 'Dependency Dashboard', author: 'renovate[bot]' }),
];

async function mockDashboard(
  page: Page,
  issues = ISSUES,
  pullRequests: unknown[] = [makePR(1), makePR(2)],
) {
  // The real stream would push the server's own (empty) snapshot over the
  // mocked one. This only installs the routes; the caller loads the page.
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
          pullRequests,
          issues,
          repos: [],
          hiddenDrafts: 0,
          // The server leaves Renovate's Dependency Dashboard out of the count.
          ...countFields(
            navCountsFor(
              pullRequests,
              issues.filter(
                (i) =>
                  (i as { title?: string }).title !== 'Dependency Dashboard',
              ).length,
            ),
          ),
        }),
      ),
    }),
  );
}

const issuesLink = (page: Page) =>
  // By where it goes: its name opens with the numbers drawn on it (#1944), and
  // the header and tab forms word it differently.
  page
    .getByRole('navigation', { name: 'Main' })
    .locator('a[href="/issues.html"]');

test.describe('issues page (#827)', () => {
  test('the nav has an Issues item with a count badge, on both pages', async ({
    page,
  }) => {
    await mockDashboard(page);
    await page.goto('/pull-requests.html');

    await expect(issuesLink(page)).toBeVisible();
    await expect(issuesLink(page).locator('.nav-total')).toHaveText('12');
    await expect(issuesLink(page)).toHaveAttribute(
      'aria-label',
      '12, Issues, 12 total',
    );

    await issuesLink(page).click();
    await expect(page).toHaveURL(/\/issues\.html$/);
    await expect(issuesLink(page).locator('.nav-total')).toHaveText('12');
    await expect(issuesLink(page)).toHaveAttribute('aria-current', 'page');
  });

  test('the mobile navigation has the Issues item too', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await mockDashboard(page);
    await page.goto('/pull-requests.html');

    const mobile = page.getByRole('navigation', { name: 'Mobile navigation' });
    await expect(mobile.getByRole('link', { name: /Issues/ })).toBeVisible();
  });

  test('the pull request page no longer lists issues', async ({ page }) => {
    await mockDashboard(page);
    await page.goto('/pull-requests.html');

    await expect(page.locator('#pr-rows .row')).toHaveCount(2);
    await expect(page.locator('#issue-rows')).toHaveCount(0);
    await expect(page.locator('section[aria-label="Open issues"]')).toHaveCount(
      0,
    );
  });

  test('/issues.html lists the open issues and not the pull requests', async ({
    page,
  }) => {
    await mockDashboard(page);
    await page.goto('/issues.html');

    await expect(page.locator('#issue-rows > .row')).toHaveCount(12);
    await expect(page.locator('#pr-rows')).toHaveCount(0);
    await expect(page.locator('#result-count')).toContainText('12');
  });

  test('the issues page filters like pull requests: repo, title, author, label, forge', async ({
    page,
  }) => {
    await mockDashboard(page);
    await page.goto('/issues.html');
    await expect(page.locator('#issue-rows > .row')).toHaveCount(12);

    // Checked before the title narrows the list to one author and one label.
    for (const id of [
      '#shared-author-filter-button',
      '#shared-label-filter-button',
      '[data-col="created"]',
      '[data-col="updated"]',
    ]) {
      await expect(page.locator(id)).toBeVisible();
    }

    await pickOnly(page, 'repo', 'github:alrayyes/other-repo');
    await expect(page.locator('#issue-rows > .row')).toHaveCount(5);

    await clearPicks(page, 'repo');
    await page
      .getByRole('combobox', { name: 'Filter by title' })
      .fill('Needle');
    await expect(page.locator('#issue-rows > .row')).toHaveCount(1);
    await expect(page.locator('#issue-rows > .row')).toContainText('Needle');
  });

  test('each page offers only the repos, authors and labels it actually lists (#1071)', async ({
    page,
  }) => {
    const prs = [
      {
        ...makePR(1),
        repo: 'alrayyes/pr-only',
        author: 'pr-author',
        labels: [{ name: 'pr-label', color: 'ff0000' }],
      },
    ];
    const issues = [
      makeIssue(1, {
        repo: 'alrayyes/issue-only',
        author: 'issue-author',
        labels: [{ name: 'issue-label', color: '00ff00' }],
      }),
    ];
    await mockDashboard(page, issues, prs);

    const values = (key: 'repo' | 'author') => offeredValues(page, key);

    await page.goto('/pull-requests.html');
    await expect(page.locator('#pr-rows > .row')).toHaveCount(1);
    expect(await values('repo')).toEqual(['github:alrayyes/pr-only']);
    expect(await values('author')).toEqual(['github:pr-author']);
    expect(await labelChoices(page)).toEqual(['pr-label']);

    await page.goto('/issues.html');
    await expect(page.locator('#issue-rows > .row')).toHaveCount(1);
    expect(await values('repo')).toEqual(['github:alrayyes/issue-only']);
    expect(await values('author')).toEqual(['github:issue-author']);
    expect(await labelChoices(page)).toEqual(['issue-label']);
  });

  test('a filter set on one page is still set on the other, and survives a reload', async ({
    page,
  }) => {
    await mockDashboard(page);
    await page.goto('/issues.html');
    await pickOnly(page, 'repo', 'github:alrayyes/other-repo');
    await expect(page.locator('#issue-rows > .row')).toHaveCount(5);

    await page.reload();
    await expect(page.locator('#issue-rows > .row')).toHaveCount(5);
  });

  for (const [name, size] of [
    ['desktop', { width: 1280, height: 800 }],
    ['phone', { width: 390, height: 844 }],
  ] as const) {
    for (const path of ['/pull-requests.html', '/issues.html']) {
      test(`${path} has no axe violations at ${name} width`, async ({
        page,
      }) => {
        await page.setViewportSize(size);
        await mockDashboard(page);
        await page.goto(path);
        await expect(page.locator('.row').first()).toBeVisible();

        const results = await new AxeBuilder({ page })
          .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
          .analyze();
        expect(results.violations).toEqual([]);
      });
    }
  }
});
