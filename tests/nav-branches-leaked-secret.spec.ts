import AxeBuilder from '@axe-core/playwright';
import { expect, type Route } from '@playwright/test';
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

// #8044: a leaked secret puts a key on the Branches link, on every page, and
// the link's name says it. The pill's markup is in the NavPills stories and
// the wording in nav-labels.test.ts; a browser is only here to show the count
// comes with the snapshot (#8321), so a page other than Branches asks for no list.

const alerts = {
  alerts: [
    {
      forge: 'github',
      fullName: 'acme/leaky',
      number: 3,
      secretType: 'Example API Token',
      validity: 'active',
      createdAt: new Date(Date.now() - 3 * 86_400_000).toISOString(),
      url: 'https://example.com/acme/leaky/security/secret-scanning/3',
    },
  ],
};

const stamp = new Date().toISOString();

const branches = mainBranchesBody({
  generatedAt: stamp,
  counts: { failed: 0, running: 0, none: 0, passed: 1, total: 1 },
  forges: [forgeHealth('github', { repoCount: 1 })],
  branches: [
    {
      forge: 'github',
      fullName: 'acme/leaky',
      url: 'https://example.com/acme/leaky',
      branch: 'main',
      status: 'passed',
      commit: {
        sha: 'd98f3c2',
        subject: 'fix: a change',
        author: 'sre-dev',
        committedAt: stamp,
      },
      failingJobs: [],
      finishedAt: stamp,
      durationSeconds: 60,
      runUrl: 'https://example.com/acme/leaky/actions/runs/1',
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
    },
  ],
});

const dashboard = dashboardBody({
  generatedAt: stamp,
  readIntervalSeconds: 600,
  firstRefreshDone: true,
  forges: [forgeHealth('github', { repoCount: 1 })],
  repos: [],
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
  ...countFields(navCountsFor([], 0), 1),
});

const json = (body: unknown) => (route: Route) =>
  route.fulfill({
    status: 200,
    contentType: 'application/json',
    body: JSON.stringify(body),
  });

// Settings draws the key from the snapshot, Branches from its own page's list.
for (const [path, width] of [
  ['/settings.html', 390],
  ['/settings.html', 768],
  ['/settings.html', 1280],
  ['/', 390],
  ['/', 1280],
] as const) {
  test(`the Branches link has a key while a secret is leaked, on ${path} at ${width}px (#8044)`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height: 800 });
    const alertReads: string[] = [];
    await page.route('**/api/v1/secret-alerts*', (route) => {
      alertReads.push(route.request().url());
      return json(alerts)(route);
    });
    await page.route('**/api/v1/dashboard/stream*', (route) => route.abort());
    await page.route('**/api/v1/dashboard', json(dashboard));
    await page.route('**/api/v1/main-branches*', json(branches));
    await page.goto(path);

    const link = page.locator(
      width < 768 ? '.bottom-nav a[href="/"]' : 'header nav a[href="/"]',
    );
    await expect(link.locator('.nav-marker-secret')).toBeVisible();
    await expect(link).toHaveAttribute('aria-label', /1 leaked secret/);

    // Only the Branches page keeps its own read, for its card.
    if (path !== '/') expect(alertReads).toEqual([]);

    const results = await new AxeBuilder({ page })
      .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
      .analyze();
    expect(results.violations).toEqual([]);
  });
}
