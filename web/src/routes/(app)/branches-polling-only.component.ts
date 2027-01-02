// A repo with no confirmed webhook wears a chip on Branches, and "Show only
// these" narrows the page to those rows (#4028). Settings, Repositories is
// settings-repositories-polling.component.ts.
// Moved from tests/polling-only.spec.ts (#5931).

import type { Subject } from '../../../../tests/checks-feed-helper';
import * as checksFeed from '../../../../tests/checks-feed-helper';
import { mainBranchesBody } from '../../../../tests/main-branches-body-helper';
import { dashboardBody, forgeHealth } from '../../lib/data/dashboard-mock';
import { settleDashboardRead } from '../../lib/data/dashboard-read.svelte.js';
import {
  AxeBuilder,
  expect,
  onHarness,
  type Page,
  type Route,
  test,
} from '../../lib/page/pipeline-run-output-harness';

const serveChecks = onHarness(checksFeed.serveChecks);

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
  advisories: { state: 'unknown', count: 0 },
});

async function mockBranches(page: Page, rows: ReturnType<typeof branch>[]) {
  await page.route('**/api/v1/forge-notifications*', (route: Route) =>
    route.fulfill({ json: { forgejo: 'off', notifications: [] } }),
  );
  await page.route(
    '**/api/v1/main-branches',
    json(() =>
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

// The app's layout reads the dashboard and the page follows that read.
async function openBranches(page: Page) {
  await page.goto('/');
  settleDashboardRead(await (await fetch('/api/v1/dashboard')).json());
}

test.describe('branches: polling only', () => {
  test('a polling repo wears a chip that links to Settings, apart from the forge chip', async ({
    page,
  }) => {
    await mockDashboard(page, REPOS);
    await mockBranches(page, [
      branch('github', 'live'),
      branch('forgejo', 'unreachable'),
    ]);
    await openBranches(page);
    const rows = page.getByTestId('main-branch-row');
    await expect(rows).toHaveCount(2);
    const chip = rows
      .filter({ hasText: 'demo/unreachable' })
      .getByTestId('polling-only-chip');
    await expect(chip).toContainText('Polling only');
    await expect(
      chip.getByRole('link', { name: 'See why in Settings' }),
    ).toHaveAttribute('href', '/settings.html#repositories');
    await expect(
      rows.filter({ hasText: 'demo/live' }).getByTestId('polling-only-chip'),
    ).toHaveCount(0);
    await expect(page.locator('#mb-polling')).toContainText(
      '2 repos refresh on a schedule instead of instantly',
    );
  });

  test('each "See why in Settings" link names its repo and is 28px tall', async ({
    page,
  }) => {
    await mockDashboard(page, [
      repo('forgejo', 'one', { hasWebhook: false }),
      repo('github', 'two', { hasWebhook: false }),
    ]);
    await mockBranches(page, [
      branch('forgejo', 'one'),
      branch('github', 'two'),
    ]);
    await openBranches(page);
    const links = page.getByTestId('polling-only-chip').getByRole('link');
    await expect(links).toHaveCount(2);
    const names = await links.evaluateAll((els) =>
      els.map((e) => (e.textContent ?? '').replace(/\s+/g, ' ').trim()),
    );
    expect(new Set(names).size).toBe(2);
    for (const name of names) expect(name).toContain('See why in Settings');
    await expect(
      page.getByRole('link', {
        name: 'See why in Settings for demo/one',
      }),
    ).toBeVisible();
    for (const box of await links.evaluateAll((els) =>
      els.map((e) => e.getBoundingClientRect().height),
    ))
      expect(box).toBeGreaterThanOrEqual(28);
  });

  for (const [mode, width] of [
    ['light', 390],
    ['dark', 1280],
    ['dark', 390],
  ] as const) {
    test(`Branches with polling-only rows has no axe violations at ${width}px in ${mode}`, async ({
      page,
    }) => {
      await page.emulateMedia({ colorScheme: mode });
      await page.setViewportSize({ width, height: 900 });
      await mockDashboard(page, REPOS);
      await mockBranches(page, [
        branch('github', 'live'),
        branch('forgejo', 'unreachable'),
      ]);
      await openBranches(page);
      await expect(page.getByTestId('polling-only-chip')).toBeVisible();
      await expectNoAxeViolations(page);
    });
  }

  // #5548: the stream watches only a few rows, so they must be rows on screen.
  test('Show only these moves the live watch to the rows it shows, and back', async ({
    page,
  }) => {
    const live = Array.from({ length: 7 }, (_, i) => `live${i}`);
    const polling = Array.from({ length: 8 }, (_, i) => `poll${i}`);
    await mockDashboard(page, [
      ...live.map((name) => repo('github', name)),
      ...polling.map((name) => repo('github', name, { hasWebhook: false })),
    ]);
    // Newest commit first, so the hooked rows lead the full list.
    await mockBranches(
      page,
      [...live, ...polling].map((name, i) => {
        const row = branch('github', name);
        row.commit.committedAt = new Date(
          Date.now() - (i + 1) * 60_000,
        ).toISOString();
        return row;
      }),
    );
    await serveChecks(page, () => []);
    let watched: string[] = [];
    page.on('request', (request) => {
      if (!request.url().endsWith('/api/v1/dashboard/stream/watch')) return;
      const { subjects } = request.postDataJSON() as { subjects: Subject[] };
      watched = subjects
        .map((s) => s.fullName)
        .sort((a, b) => a.localeCompare(b));
    });
    const firstSeven = (names: string[]) =>
      names.slice(0, 7).map((name) => `demo/${name}`);
    await openBranches(page);
    await expect.poll(() => watched).toEqual(firstSeven(live));

    const pill = page.getByRole('button', { name: 'Show only these' });
    await pill.click();
    await expect(page.getByTestId('main-branch-row')).toHaveCount(8);
    await expect.poll(() => watched).toEqual(firstSeven(polling));

    await pill.click();
    await expect.poll(() => watched).toEqual(firstSeven(live));
  });

  test('no notice when every repo has a hook', async ({ page }) => {
    await mockDashboard(page, [repo('github', 'live')]);
    await mockBranches(page, [branch('github', 'live')]);
    await openBranches(page);
    await expect(page.getByTestId('main-branch-row')).toHaveCount(1);
    await expect(page.locator('#mb-polling')).toHaveCount(0);
  });
});
