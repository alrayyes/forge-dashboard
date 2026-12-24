import AxeBuilder from '@axe-core/playwright';
import { expect, type Page, type Route } from '@playwright/test';
import { dashboardBody } from './dashboard-body-helper';
import { forgeHealth } from './forge-health-helper';
import { mainBranchesBody } from './main-branches-body-helper';
import {
  branchFields,
  countFields,
  draftFields,
  navCountsFor,
} from './nav-counts-helper';
import { test } from './server-fixture';

// Opening Branches or Insights after the first read drew a loading state for
// as long as the next read took, since each visit threw the last answer away.
// The page now draws from the read the layout holds, and the next read only
// refreshes it. Why this is a browser journey: the layout, the page and the
// route change are what lose the answer, and no component mounts all three.

const stamp = new Date().toISOString();

const row = (fullName: string) => ({
  forge: 'github',
  fullName,
  url: `https://example.com/${fullName}`,
  branch: 'main',
  status: 'passed',
  commit: {
    sha: 'd98f3c2',
    subject: `fix: change in ${fullName}`,
    author: 'sre-dev',
    committedAt: stamp,
  },
  failingJobs: [],
  finishedAt: stamp,
  durationSeconds: 60,
  runUrl: `https://example.com/${fullName}/actions/runs/1`,
  checks: {
    passed: 0,
    running: 0,
    waiting: 0,
    failed: 0,
    skipped: 0,
    unknown: 0,
  },
  latestRelease: null,
  staleSince: null,
});

const branches = mainBranchesBody({
  generatedAt: stamp,
  counts: { failed: 0, running: 0, none: 0, passed: 2, total: 2 },
  branches: [row('acme/web'), row('acme/api')],
  forges: [forgeHealth('github', { repoCount: 2 })],
});

const repo = (name: string, hasWebhook: boolean) => ({
  forge: 'github',
  fullName: `acme/${name}`,
  url: `https://example.com/acme/${name}`,
  hasWebhook,
  canManageWebhooks: false,
  ignored: false,
  ignoredPRs: false,
  ignoredIssues: false,
  autoUpdateBranch: false,
  rebaseBots: false,
  autoUpdateBranchOwn: false,
  rebaseBotsOwn: false,
});

const dashboard = dashboardBody({
  generatedAt: stamp,
  readIntervalSeconds: 600,
  firstRefreshDone: true,
  forges: [forgeHealth('github', { repoCount: 2 })],
  repos: [repo('web', true), repo('api', false)],
  pullRequests: [],
  issues: [],
  hiddenDrafts: 0,
  hideDependencyDashboard: false,
  ignoredTitlesSet: false,
  recentlyStarted: false,
  ...branchFields(branches),
  ...draftFields({ pullRequests: 0, releases: 0, bots: 0 }),
  autoMerged: [],
  queuedActions: [],
  ...countFields(navCountsFor([], 0)),
});

// The first read of each URL answers at once. Every later one is held until
// `release`, which stands for a server that takes seconds, and the test ends
// by letting them answer.
async function serve(page: Page) {
  let release!: () => void;
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  const seen = new Set<string>();
  const answer = (body: unknown) => async (route: Route) => {
    const path = new URL(route.request().url()).pathname;
    if (seen.has(path)) await gate;
    seen.add(path);
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify(body),
    });
  };
  await page.route('**/api/v1/dashboard/stream*', (r) => r.abort());
  await page.route('**/api/v1/dashboard', answer(dashboard));
  await page.route('**/api/v1/main-branches', answer(branches));
  return release;
}

const rows = (page: Page) => page.getByTestId('main-branch-row');

test('Branches and Insights draw from the held read, before the next one answers', async ({
  page,
}) => {
  const release = await serve(page);
  const first = page.waitForResponse('**/api/v1/dashboard');
  await page.goto('/');
  await first;
  await expect(rows(page)).toHaveCount(2);

  await page.locator('.app-nav a[href="/insights.html"]').click();
  await expect(page.locator('#insights-tracked')).toHaveText(
    '2 repositories tracked',
  );
  await expect(page.getByTestId('list-skeleton')).toHaveCount(0);
  await expect(page.getByTestId('first-refresh-status')).not.toHaveText(
    'Loading your insights…',
  );
  const insights = await new AxeBuilder({ page }).analyze();
  expect(insights.violations).toEqual([]);

  await page.locator('.app-nav a[href="/"]').first().click();
  await expect(rows(page)).toHaveCount(2);
  await expect(page.getByText('Loading the main branches')).toHaveCount(0);
  await expect(page.locator('.list-region[aria-busy="true"]')).toHaveCount(0);
  const branchesPage = await new AxeBuilder({ page }).analyze();
  expect(branchesPage.violations).toEqual([]);

  release();
  await expect(rows(page)).toHaveCount(2);
});
