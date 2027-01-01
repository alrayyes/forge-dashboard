import AxeBuilder from '@axe-core/playwright';
import { expect, type Page, type Route } from '@playwright/test';
import { dashboardBody } from './dashboard-body-helper';
import { forgeHealth } from './forge-health-helper';
import { mainBranchesBody } from './main-branches-body-helper';
import { countFields } from './nav-counts-helper';
import { test } from './server-fixture';

// The header counts every branch, polling or not (#4028). The rest of the
// polling only checks are component tests; this one needs the app's layout.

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

const json = (body: object) => (route: Route) =>
  route.fulfill({
    status: 200,
    contentType: 'application/json',
    body: JSON.stringify(body),
  });

async function mockDashboard(
  page: Page,
  repos: Record<string, unknown>[],
  extra: Record<string, unknown> = {},
) {
  await page.route('**/api/v1/dashboard/stream*', (route) => route.abort());
  await page.route(
    '**/api/v1/dashboard*',
    json(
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

const branch = (forge: string, name: string, status = 'passed') => ({
  forge,
  fullName: `demo/${name}`,
  url: `https://example.com/demo/${name}`,
  branch: 'main',
  status,
  commit: {
    sha: 'd98f3c2',
    subject: 'fix: a change',
    author: 'dev',
    committedAt: new Date(Date.now() - 30 * 60_000).toISOString(),
  },
  failingJobs: [],
  finishedAt: null,
  durationSeconds: null,
  runUrl: `https://example.com/demo/${name}/actions/runs/1`,
  checks: { passed: 0, running: 0, waiting: 0, failed: 0 },
  latestRelease: null,
  staleSince: null,
  advisories: { state: 'unknown', count: 0, highest: null, url: '' },
});

async function mockBranches(page: Page, rows: ReturnType<typeof branch>[]) {
  await page.route(
    '**/api/v1/main-branches',
    json(
      mainBranchesBody({
        forges: [forgeHealth('github'), forgeHealth('forgejo')],
        generatedAt: new Date().toISOString(),
        counts: {
          failed: 0,
          passed: rows.length,
          running: 0,
          cancelled: 0,
          awaitingApproval: 0,
          none: 0,
          total: rows.length,
        },
        branches: rows,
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

test.describe('branches: polling only', () => {
  test('Show only these narrows the list and the chip counts, Clear filters undoes it, axe is clean', async ({
    page,
  }) => {
    // The header draws counts only for a snapshot that carries them; its
    // Branches pill then reads the page's own rows.
    const zero = { total: 0, failed: 0, running: 0, passed: 0 };
    await mockDashboard(page, REPOS, {
      ...countFields({
        branches: zero,
        pullRequests: zero,
        issues: { total: 0 },
        releases: zero,
        bots: zero,
      }),
    });
    // The one running branch has a hook, so it isn't a polling row.
    await mockBranches(page, [
      branch('github', 'live', 'running'),
      branch('github', 'no-token'),
      branch('forgejo', 'unreachable', 'failed'),
    ]);
    await page.goto('/');
    const rows = page.getByTestId('main-branch-row');
    await expect(rows).toHaveCount(3);
    const chip = (group: string, name: RegExp) =>
      page
        .getByRole('radiogroup', { name: group, exact: true })
        .getByRole('radio', { name });
    await expect(chip('Status', /^All$/)).toBeVisible();
    await expect(chip('Status', /^Running 1$/)).toBeVisible();
    await expect(chip('Forge', /^GitHub 2$/)).toBeVisible();

    const pill = page.getByRole('button', { name: 'Show only these' });
    await pill.click();

    await expect(pill).toHaveAttribute('aria-pressed', 'true');
    await expect(rows).toHaveCount(2);
    await expect(chip('Status', /^All$/)).toBeVisible();
    await expect(chip('Status', /^Passing 1$/)).toBeVisible();
    await expect(chip('Status', /^Running 0$/)).toHaveAttribute(
      'data-no-match',
      'true',
    );
    await expect(chip('Forge', /^All$/)).toBeVisible();
    await expect(chip('Forge', /^GitHub 1$/)).toBeVisible();
    await expect(chip('Forge', /^Forgejo 1$/)).toBeVisible();
    // The header counts every branch, polling or not.
    await expect(
      page.locator('header nav a[href="/"] .nav-running'),
    ).toHaveText('1');
    await expectNoAxeViolations(page);
    await chip('Status', /^Failing 1$/).click();
    await expect(rows).toHaveCount(1);
    await page.getByRole('button', { name: 'Clear filters' }).click();
    await expect(rows).toHaveCount(3);
    await expect(pill).toHaveAttribute('aria-pressed', 'false');
    await expect(chip('Status', /^All$/)).toBeVisible();
  });
});
