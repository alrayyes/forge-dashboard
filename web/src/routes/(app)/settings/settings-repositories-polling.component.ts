// Repos with no confirmed webhook refresh on a schedule, and Settings,
// Repositories says so, and why (#4028). Branches is
// branches-polling-only.component.ts.
// Moved from tests/polling-only.spec.ts (#5931).

import {
  AxeBuilder,
  expect,
  type Page,
  type Route,
  test,
} from '../../../lib/page/pipeline-run-output-harness';
import {
  dashboardBody,
  forgeHealth,
  openRepositories,
} from './settings-repositories-harness';

const repo = (
  forge: string,
  name: string,
  extra: Record<string, unknown> = {},
) => ({
  forge,
  fullName: `demo/${name}`,
  url: `https://example.com/demo/${name}`,
  hasWebhook: true,
  canManageWebhooks: true,
  ignored: false,
  ignoredPRs: false,
  ignoredIssues: false,
  autoUpdateBranch: false,
  rebaseBots: false,
  autoUpdateBranchOwn: false,
  rebaseBotsOwn: false,
  ...extra,
});

// Built on each request: an answer older than the one the page holds is
// dropped.
const json = (body: () => object) => (route: Route) =>
  route.fulfill({
    status: 200,
    contentType: 'application/json',
    body: JSON.stringify(body()),
  });

async function mockDashboard(
  page: Page,
  repos: Record<string, unknown>[],
  extra: Record<string, unknown> = {},
) {
  await page.route(
    '**/api/v1/dashboard*',
    json(() =>
      dashboardBody({
        generatedAt: new Date().toISOString(),
        forges: [forgeHealth('github'), forgeHealth('forgejo')],
        pullRequests: [],
        issues: [],
        repos,
        ...extra,
      }),
    ),
  );
}

async function expectNoAxeViolations(page: Page) {
  const results = await new AxeBuilder({ page })
    .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
    .analyze();
  expect(results.violations).toEqual([]);
}

const REPOS = [
  repo('github', 'live'),
  repo('github', 'no-token', { hasWebhook: false, canManageWebhooks: false }),
  repo('forgejo', 'unreachable', { hasWebhook: false }),
  repo('forgejo', 'ignored', { hasWebhook: false, ignored: true }),
];

test.describe('settings, repositories: polling only', () => {
  test('the notice counts the repos and is not drawn at zero', async ({
    page,
  }) => {
    await mockDashboard(page, REPOS);
    await openRepositories();
    await expect(page.locator('#repositories-polling')).toContainText(
      '2 repos refresh on a schedule instead of instantly',
    );
    await page.unroute('**/api/v1/dashboard*');
    await mockDashboard(page, [repo('github', 'live')]);
    await openRepositories();
    await expect(page.locator('#repositories-rows tr')).toHaveCount(1);
    await expect(page.locator('#repositories-polling')).toHaveCount(0);
  });

  test('one repo is singular', async ({ page }) => {
    await mockDashboard(page, [
      repo('github', 'live'),
      repo('github', 'poll', { hasWebhook: false }),
    ]);
    await openRepositories();
    await expect(page.locator('#repositories-polling')).toContainText(
      '1 repo refreshes on a schedule instead of instantly',
    );
  });

  test('Show only these is ANDed with forge and search, and Clear filters undoes it', async ({
    page,
  }) => {
    // Two polling repos on one forge: with one row left there is no search box.
    await mockDashboard(page, [
      ...REPOS,
      repo('forgejo', 'also', { hasWebhook: false }),
    ]);
    await openRepositories();
    const rows = page.locator('#repositories-rows tr');
    await expect(rows).toHaveCount(4);
    const pill = page.getByRole('button', { name: 'Show only these' });
    await expect(pill).toHaveAttribute('aria-pressed', 'false');
    await pill.click();
    await expect(pill).toHaveAttribute('aria-pressed', 'true');
    await expect(rows).toHaveCount(3);
    await page.getByRole('radio', { name: /^Forgejo/ }).click();
    await expect(rows).toHaveCount(2);
    await page.locator('#repositories-search').fill('live');
    await expect(page.locator('#repositories-no-results')).toContainText(
      'No repos match these filters',
    );
    await page.getByRole('button', { name: 'Clear filters' }).click();
    await expect(rows).toHaveCount(4);
    await expect(pill).toHaveAttribute('aria-pressed', 'false');
  });

  test('the filter lets go when the last polling repo is ignored (#4786)', async ({
    page,
  }) => {
    await mockDashboard(page, [
      repo('github', 'live'),
      repo('github', 'poll', { hasWebhook: false }),
    ]);
    await page.route('**/api/v1/repos/ignore', (route) =>
      route.fulfill({ status: 204 }),
    );
    await openRepositories();
    const rows = page.locator('#repositories-rows tr');
    await page.getByRole('button', { name: 'Show only these' }).click();
    await expect(rows).toHaveCount(1);
    await page
      .getByRole('combobox', { name: 'Ignore demo/poll' })
      .selectOption('both');
    await expect(page.locator('#repositories-polling')).toHaveCount(0);
    // The ignored row stays until the next filter change, beside the rest.
    await expect(rows).toHaveCount(2);
    await expect(rows.nth(0)).toContainText('demo/live');
    await expect(rows.nth(1)).toContainText('demo/poll');
    await expect(page.locator('#repositories-no-results')).toHaveCount(0);
    await expectNoAxeViolations(page);
    await page.emulateMedia({ colorScheme: 'dark' });
    await expectNoAxeViolations(page);
  });

  test('each polling row says why and where to fix it', async ({ page }) => {
    await mockDashboard(page, REPOS);
    await openRepositories();
    const token = page
      .locator('#repositories-rows tr')
      .filter({ hasText: 'demo/no-token' });
    await expect(token).toContainText(
      'Polling only: your token cannot manage webhooks here.',
    );
    await expect(
      token.getByRole('link', { name: 'Fix in Connections' }),
    ).toHaveAttribute('href', '/settings.html#connections');
    await expect(
      page.locator('#repositories-rows tr').filter({ hasText: 'demo/live' }),
    ).not.toContainText('Polling only');
  });

  test('an unreachable address says the forge cannot reach the dashboard', async ({
    page,
  }) => {
    await mockDashboard(page, REPOS, {
      webhookOriginProblem: 'the address is private',
    });
    await openRepositories();
    const row = page
      .locator('#repositories-rows tr')
      .filter({ hasText: 'demo/unreachable' });
    await expect(row).toContainText(
      'Polling only: the forge cannot reach this dashboard.',
    );
    await expect(
      row.getByRole('link', { name: 'See the guide' }),
    ).toHaveAttribute('href', '/help/why-a-repo-has-no-webhook');
  });

  test('a deep link scrolls the pill into view', async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 300 });
    const many = Array.from({ length: 20 }, (_, i) => repo('github', `r${i}`));
    await mockDashboard(page, [
      ...many,
      repo('github', 'poll', { hasWebhook: false }),
    ]);
    await openRepositories();
    const pill = page.getByRole('button', { name: 'Show only these' });
    await expect(pill).toBeInViewport();
  });

  test('axe is clean on desktop and phone, light and dark', async ({
    page,
  }) => {
    await mockDashboard(page, REPOS);
    await openRepositories();
    await expect(page.locator('#repositories-polling')).toBeVisible();
    await expectNoAxeViolations(page);
    await page.emulateMedia({ colorScheme: 'dark' });
    await expectNoAxeViolations(page);
    await page.emulateMedia({ colorScheme: 'light' });
    await page.setViewportSize({ width: 390, height: 844 });
    await expectNoAxeViolations(page);
  });
});
