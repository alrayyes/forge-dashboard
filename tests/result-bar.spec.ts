import AxeBuilder from '@axe-core/playwright';
import { expect, type Page, type Route } from '@playwright/test';
import { dashboardBody } from './dashboard-body-helper';
import { forgeHealth } from './forge-health-helper';
import { countFields, navCountsFor } from './nav-counts-helper';
import { test } from './server-fixture';

// The count, the Filtered tag and the sort in the list header (#5896), and
// Clear filters at the end of the search row (#4288, #5896). The menu pill keeps the unfiltered total, and a
// polite live region says "N of M" when a filter changes it.
// https://github.com/alrayyes/forge-dashboard/issues/4288

const NOW = new Date().toISOString();

const pr = (number: number, title: string) => ({
  forge: 'github',
  repo: 'acme/app',
  number,
  title,
  url: `https://example.com/pull/${number}`,
  author: 'claude',
  draft: false,
  ci: 'success',
  labels: [],
  createdAt: NOW,
  updatedAt: NOW,
  mergeStatus: 'mergeable',
});

const PRS = [
  pr(1, 'Alpha one'),
  pr(2, 'Alpha two'),
  pr(3, 'Beta one'),
  pr(4, 'Beta two'),
];

async function open(page: Page) {
  await page.route('**/api/v1/dashboard/stream*', (route: Route) =>
    route.abort(),
  );
  await page.route('**/api/v1/dashboard*', (route: Route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify(
        dashboardBody({
          generatedAt: NOW,
          forges: [forgeHealth('github')],
          pullRequests: PRS,
          issues: [],
          openIssueCount: 0,
          ...countFields(navCountsFor(PRS, 0)),
          repos: [],
          hiddenDrafts: 0,
        }),
      ),
    }),
  );
  await page.goto('/pull-requests.html');
}

const bar = (page: Page) => page.locator('.search-actions');
const filterTo = (page: Page, text: string) =>
  page.locator('#title-filter').fill(text);

for (const [name, width, height] of [
  ['desktop', 1280, 800],
  ['phone', 390, 844],
] as const) {
  test.describe(`the list header and Clear filters, ${name} (#4288)`, () => {
    test.beforeEach(async ({ page }) => {
      await page.setViewportSize({ width, height });
      await open(page);
    });

    test('no filter: "4 pull requests", no Filtered tag, Clear filters disabled', async ({
      page,
    }) => {
      await expect(page.locator('#result-count')).toHaveText('4 pull requests');
      await expect(page.locator('#result-tag')).toBeHidden();
      const clear = bar(page).locator('#clear-filters-button');
      await expect(clear).toBeVisible();
      await expect(clear).toBeDisabled();
    });

    test('the header draws the one count on the page (#4788, #5896)', async ({
      page,
    }) => {
      await expect(page.locator('#pr-count')).toHaveCount(0);
      const count = page.locator('.board-head #result-count');
      await expect(count).toHaveText('4 pull requests');
      await expect(count).toBeVisible();
      expect(
        await count.evaluate((el) => el.closest('[aria-hidden="true"]')),
      ).toBeNull();
      await filterTo(page, 'Alpha');
      await expect(page.locator('#pr-count')).toHaveCount(0);
      await expect(count).toHaveText('2 of 4 pull requests');
    });

    test('a filter reads "2 of 4 pull requests" with a Filtered tag, and Clear filters resets', async ({
      page,
    }) => {
      await filterTo(page, 'Alpha');
      await expect(page.locator('#result-count')).toHaveText(
        '2 of 4 pull requests',
      );
      await expect(page.locator('#result-tag')).toHaveText('Filtered');
      await expect(page.locator('.row')).toHaveCount(2);
      await bar(page).locator('#clear-filters-button').click();
      await expect(page.locator('#result-count')).toHaveText('4 pull requests');
      await expect(page.locator('#result-tag')).toBeHidden();
      await expect(page.locator('.row')).toHaveCount(4);
    });

    test('Enter on a focused Clear filters hands focus to the filter bar, not the page', async ({
      page,
    }) => {
      await filterTo(page, 'Alpha');
      const clear = bar(page).locator('#clear-filters-button');
      await clear.focus();
      await expect(clear).toBeFocused();
      await page.keyboard.press('Enter');
      await expect(clear).toBeVisible();
      await expect(clear).toBeDisabled();
      const where = await page.evaluate(() => ({
        tag: document.activeElement?.tagName,
        inBar: !!document.activeElement?.closest('.filter-bar'),
      }));
      expect(where.tag).not.toBe('BODY');
      expect(where.inBar).toBe(true);
    });

    test('the sort select sits on the search row, 32px high, 44px on a phone, and reads "Sorted by <choice>"', async ({
      page,
    }) => {
      const sort = page.locator('.filter-bar-top #pr-sort-select');
      await expect(sort).toBeVisible();
      await expect(sort).toHaveAccessibleName(/sort/i);
      await expect(sort.locator('option:checked')).toHaveText(
        'Sorted by Last activity',
      );
      const box = await sort.boundingBox();
      expect(Math.round(box?.height ?? 0)).toBe(width > 760 ? 32 : 44);
      await sort.selectOption('created');
      await expect(sort.locator('option:checked')).toHaveText(
        'Sorted by Created',
      );
    });

    test('the menu pill keeps the unfiltered total and its name says the numbers', async ({
      page,
    }) => {
      const link = page.locator('a[href="/pull-requests.html"]').first();
      await expect(link).toHaveAttribute('aria-label', /4/);
      const before = await link.getAttribute('aria-label');
      await filterTo(page, 'Alpha');
      await expect(page.locator('#result-count')).toHaveText(
        '2 of 4 pull requests',
      );
      await expect(link).toHaveAttribute('aria-label', before ?? '');
    });

    test('a polite live region announces "N of M" when a filter changes the count', async ({
      page,
    }) => {
      const live = page.locator('#result-live');
      await expect(live).toHaveAttribute('role', 'status');
      await expect(live).toHaveAttribute('aria-live', 'polite');
      await filterTo(page, 'Alpha');
      await expect(live).toHaveText('2 of 4 pull requests');
      await filterTo(page, '');
      await expect(live).toHaveText('4 pull requests');
    });

    test('axe finds nothing in the bar, filtered or not, light and dark (the Filtered tag keeps 4.5:1)', async ({
      page,
    }) => {
      for (const [text, scheme] of [
        ['', 'light'],
        ['Alpha', 'light'],
        ['Alpha', 'dark'],
      ] as const) {
        await page.emulateMedia({ colorScheme: scheme });
        await filterTo(page, text);
        await expect(page.locator('#result-count')).toContainText(
          text ? '2 of 4' : '4 pull',
        );
        const results = await new AxeBuilder({ page })
          .include('.filter-bar')
          .include('section.board .board-head')
          .analyze();
        expect(results.violations).toEqual([]);
      }
    });
  });
}
