import AxeBuilder from '@axe-core/playwright';
import { expect, type Page, type Route } from '@playwright/test';
import { dashboardBody } from './dashboard-body-helper';
import { forgeHealth } from './forge-health-helper';
import { countFields, navCountsFor } from './nav-counts-helper';
import { test } from './server-fixture';

// Every row that names a repository leads with its forge's mark, named for a
// screen reader, on Pull requests, Issues, Bots and the Audit log, while the
// rows come from more than one forge. Invented data only.
// https://github.com/alrayyes/forge-dashboard/issues/7860

const AXE_TAGS = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'];
const REPOS = [
  { forge: 'github', repo: 'example-org/sample-app', word: 'GitHub' },
  { forge: 'forgejo', repo: 'demo-team/widget-kit', word: 'Forgejo' },
];

const ago = (n: number) => new Date(Date.now() - n * 60_000).toISOString();

const pull = (number: number, over: Record<string, unknown>) => ({
  number,
  title: `Change ${number}`,
  url: `https://example.com/pull/${number}`,
  author: 'ada-example',
  draft: false,
  ci: 'success',
  labels: [],
  createdAt: ago(120),
  updatedAt: ago(120),
  mergeStatus: 'mergeable',
  behind: false,
  kind: 'regular',
  ...over,
});

const issue = (number: number, over: Record<string, unknown>) => ({
  number,
  title: `Problem ${number}`,
  url: `https://example.com/issues/${number}`,
  author: 'ada-example',
  labels: [],
  createdAt: ago(120),
  updatedAt: ago(120),
  ...over,
});

const PULLS = REPOS.map((r, i) => pull(i + 1, r));
const BOTS = REPOS.map((r, i) =>
  pull(i + 10, { ...r, kind: 'dependency', author: 'dependabot' }),
);
const ISSUES = REPOS.map((r, i) => issue(i + 1, r));

async function mock(page: Page, pullRequests: unknown[], issues: unknown[]) {
  await page.route('**/api/v1/dashboard/stream*', (r) => r.abort());
  await page.route('**/api/v1/dashboard*', (route: Route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify(
        dashboardBody({
          generatedAt: new Date().toISOString(),
          forges: [forgeHealth('github'), forgeHealth('forgejo')],
          pullRequests,
          issues,
          openIssueCount: issues.length,
          ...countFields(navCountsFor(pullRequests, issues.length)),
        }),
      ),
    }),
  );
}

async function expectMarks(page: Page, rows: string) {
  for (const { repo, forge, word } of REPOS) {
    const row = page.locator(rows, { hasText: repo });
    // Rows draw it in .forge-mark-cell, the Audit log target in .target-mark.
    const cell = row.locator('.forge-mark-cell, .target-mark');
    await expect(cell.locator('svg.forge-mark')).toHaveAttribute(
      'data-mark',
      forge,
    );
    await expect(cell.locator('svg.forge-mark')).toHaveAttribute(
      'aria-hidden',
      'true',
    );
    await expect(cell.locator('.sr-only')).toHaveText(word);
    await expect(row.locator('.forge-badge')).toHaveCount(0);
  }
  const results = await new AxeBuilder({ page }).withTags(AXE_TAGS).analyze();
  expect(results.violations).toEqual([]);
}

test.describe('the forge mark on every row that names a repository (#7860)', () => {
  test('Pull requests rows', async ({ page }) => {
    await mock(page, PULLS, []);
    await page.goto('/pull-requests.html');
    await expectMarks(page, '#pr-rows > .row');
  });

  test('Bots rows', async ({ page }) => {
    await mock(page, BOTS, []);
    await page.goto('/bots.html');
    await expectMarks(page, '#pr-rows > .row');
  });

  test('Issues rows', async ({ page }) => {
    await mock(page, [], ISSUES);
    await page.goto('/issues.html');
    await expectMarks(page, '#issue-rows > .row');
  });

  test('Audit log targets', async ({ page }) => {
    await page.route('**/api/v1/server-events/facets*', (route) =>
      route.fulfill({ status: 400, body: '{}' }),
    );
    await page.route('**/api/v1/server-events*', (route) =>
      route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          events: REPOS.map((r, i) => ({
            id: i + 1,
            at: ago(i + 1),
            type: 'forge_call',
            severity: 'info',
            subject: 'merge',
            code: 'done',
            attrs: {
              forge: r.forge,
              repo: r.repo,
              number: String(i + 1),
              initiator: 'user',
            },
          })),
          cut: false,
        }),
      }),
    );
    await mock(page, [], []);
    await page.goto('/audit-log.html');
    await expectMarks(page, '.event-row');
  });
});
