import AxeBuilder from '@axe-core/playwright';
import { expect, type Page, type Route } from '@playwright/test';
import { fullDashboard } from './server-fields-helper';
import { test } from './server-fixture';

// An Issues row reads like a pull request row: label chips, the relation once
// before its references, each reference a link with its pipeline as a glyph,
// one Activity cell, and no CI, State or action cells. Mocks
// /api/v1/dashboard only. Dummy data throughout.

const ago = (minutes: number) =>
  new Date(Date.now() - minutes * 60_000).toISOString();
const REPO = 'demo-owner/demo-repo';
const NONE = {
  passed: 0,
  running: 0,
  waiting: 0,
  failed: 0,
  skipped: 0,
  unknown: 0,
};

const linked = (number: number, ci: string, checks: object) => ({
  forge: 'github',
  repo: REPO,
  number,
  draft: false,
  pageUrl: `/pull-requests.html?pr=github/${REPO}/${number}`,
  ci,
  checks: { ...NONE, ...checks },
  awaitingWorkflowApproval: false,
  checksIncomplete: false,
});

const ISSUE = {
  forge: 'github',
  repo: REPO,
  number: 24,
  title: 'Keep the title wide when the row has references and labels',
  url: 'https://example.com/issues/24',
  author: 'demo-user',
  labels: [
    { name: 'bug', color: 'd73a4a' },
    { name: 'topic/web', color: '0075ca' },
  ],
  createdAt: ago(60),
  updatedAt: ago(5),
  linkedPullRequests: [
    linked(23, 'success', { passed: 4 }),
    linked(27, 'failure', { passed: 3, failed: 1 }),
  ],
  referencedByPullRequests: [linked(26, 'pending', { running: 2, passed: 1 })],
  shippedIn: [],
};

async function open(page: Page) {
  await page.route('**/api/v1/dashboard/stream*', (route) => route.abort());
  await page.route('**/api/v1/dashboard*', (route: Route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify(fullDashboard([], [ISSUE])),
    }),
  );
  await page.goto('/issues.html');
  await expect(page.locator('#issue-rows .row')).toHaveCount(1);
}

for (const width of [1280, 1920, 390]) {
  test.describe(`at ${width}px`, () => {
    test.use({ viewport: { width, height: 900 } });

    test('the row has chips, the relation once, glyphs, one Activity cell and no CI or State', async ({
      page,
    }) => {
      await open(page);
      const row = page.locator('#issue-rows .row');
      await expect(row.locator('.label-chip')).toHaveCount(2);
      await expect(row.locator('.linked-pr-lead')).toHaveText([
        'Closed by',
        'Refs',
      ]);
      const fixed = row.locator('.linked-pr');
      await expect(fixed).toHaveCount(3);
      await expect(fixed.nth(0)).toHaveText('#23 Passed');
      await expect(fixed.nth(1)).toHaveText('#27 Failed');
      await expect(fixed.nth(2)).toHaveText('#26 Running');
      await expect(fixed.nth(1)).toHaveAccessibleName(
        'Closed by #27 Failed. 1 of 4 checks failed, pull request, closes this issue',
      );
      await expect(
        row.locator('.ci-pill, .status-cell, .row-action-bar'),
      ).toHaveCount(0);
      await expect(row.locator('.activity')).toHaveCount(1);
    });

    test('the row keeps its height and the title its width, and axe is clean', async ({
      page,
    }) => {
      await open(page);
      const row = page.locator('#issue-rows .row');
      const box = await row.boundingBox();
      expect(box?.height ?? 0).toBeLessThanOrEqual(width === 390 ? 240 : 100);
      const title = await row
        .locator('.title-cell')
        .evaluate((el) => el.getBoundingClientRect().width);
      // The CI and State columns' width went to the title.
      expect(title).toBeGreaterThanOrEqual(width === 390 ? 250 : 480);
      const over = await page.evaluate(
        () => document.documentElement.scrollWidth > window.innerWidth,
      );
      expect(over).toBe(false);
      const results = await new AxeBuilder({ page })
        .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
        .analyze();
      expect(results.violations).toEqual([]);
    });
  });
}
