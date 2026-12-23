import { expect, type Page, type Route } from '@playwright/test';
import { dashboardBody } from './dashboard-body-helper';
import { forgeHealth } from './forge-health-helper';
import { countFields } from './nav-counts-helper';
import { test } from './server-fixture';

// The Branches nav pill and the Main branches page chips are one tally. The
// page reads /api/v1/main-branches on its own timer and the pill reads the
// dashboard snapshot on another, so a default branch whose run had only just
// failed (a job red, the pipeline still going a moment before) showed Failed on
// the page while the pill still counted it as running.
// https://github.com/alrayyes/forge-dashboard/issues/2579

type Status = 'failed' | 'running' | 'passed' | 'none';

function row(fullName: string, status: Status) {
  return {
    forge: 'github',
    fullName,
    url: `https://example.com/${fullName}`,
    branch: 'main',
    status,
    commit: {
      sha: 'd98f3c2',
      subject: `fix: change in ${fullName}`,
      author: 'sre-dev',
      committedAt: new Date(Date.now() - 30 * 60_000).toISOString(),
    },
    failingJobs: status === 'failed' ? ['release-please'] : [],
    finishedAt: null,
    durationSeconds: null,
    runUrl: `https://example.com/${fullName}/actions/runs/1`,
    checks: { passed: 0, running: 0, waiting: 0, failed: 0 },
    staleSince: null,
  };
}

const BRANCHES = [
  row('acme/php', 'failed'),
  row('acme/node', 'failed'),
  row('acme/go', 'running'),
  row('acme/python', 'running'),
  row('acme/app', 'running'),
  row('acme/docs', 'running'),
  row('acme/lib', 'passed'),
  row('acme/new', 'none'),
];

// What the pill's snapshot said a poll ago: node's run was still going.
const OLDER_NAV = {
  total: 8,
  failed: 1,
  running: 5,
  passed: 1,
  none: 1,
  awaitingApproval: 0,
};

async function open(page: Page, branches: object[] = BRANCHES) {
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
          forges: [forgeHealth('github', { repoCount: 8 })],
          pullRequests: [],
          issues: [],
          openIssueCount: 0,
          repos: [],
          hiddenDrafts: 0,
          ...countFields({
            branches: OLDER_NAV,
            pullRequests: { total: 0, failed: 0, running: 0, passed: 0 },
            issues: { total: 0 },
            releases: { total: 0, failed: 0, running: 0, passed: 0 },
            bots: { total: 0, failed: 0, running: 0, passed: 0 },
          }),
        }),
      ),
    }),
  );
  await page.route('**/api/v1/main-branches', (route: Route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        generatedAt: new Date().toISOString(),
        counts: {
          failed: 2,
          passed: 1,
          running: 4,
          cancelled: 0,
          awaitingApproval: 0,
          none: 1,
          total: branches.length,
        },
        forges: [],
        branches,
      }),
    }),
  );
  await page.goto('/');
  await expect(page.locator('[data-testid="main-branch-row"]')).toHaveCount(
    branches.length,
  );
}

const pill = (page: Page) =>
  page.locator('header nav a[href="/"]').locator('.nav-pills');
const chip = (page: Page, name: string) =>
  page
    .getByRole('radiogroup', { name: 'Status', exact: true })
    .getByRole('radio', { name })
    .locator('.filter-pill-count');

test.describe('the Branches nav pill matches the page chips (#2579)', () => {
  test('failing, running, passing and no pipeline read the same in both', async ({
    page,
  }) => {
    await open(page);

    for (const [name, kind] of [
      ['All', 'total'],
      ['Failing', 'failed'],
      ['Running', 'running'],
      ['Passing', 'passed'],
      ['No pipeline', 'none'],
    ] as const) {
      const onPage = (await chip(page, name).textContent())?.trim();
      await expect(pill(page).locator(`.nav-${kind}`)).toHaveText(onPage ?? '');
    }
    await expect(pill(page).locator('.nav-failed')).toHaveText('2');
    await expect(pill(page).locator('.nav-running')).toHaveText('4');
  });

  // A branch that only waits for a runner is filed under Queued on the page,
  // so the pill may not call it running (#7306).
  test('a queued branch is queued in the pill, not running', async ({
    page,
  }) => {
    await open(page, [
      ...BRANCHES,
      { ...row('acme/queued', 'running'), queuedOnly: true },
    ]);

    await expect(pill(page).locator('.nav-running')).toHaveText('4');
    await expect(pill(page).locator('.nav-queued')).toHaveText('1');
    await expect(chip(page, 'Queued')).toHaveText('1');
    await expect(page.locator('header nav a[href="/"]')).toHaveAccessibleName(
      /1 queued/,
    );
  });
});
