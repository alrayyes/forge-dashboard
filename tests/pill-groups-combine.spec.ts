import AxeBuilder from '@axe-core/playwright';
import { expect, type Page, type Route } from '@playwright/test';
import { dashboardBody } from './dashboard-body-helper';
import { forgeHealth } from './forge-health-helper';
import { quickPill } from './quick-pills-helper';
import { test } from './server-fixture';

// #3734: the pull request pills are four single-choice groups (Forge, CI,
// Merge, Review) that combine with AND. Each has its own All, a chip removes
// one value, Clear filters resets every group, and on a phone the groups live
// in the Filters sheet with the active count on the button.

function pr(
  number: number,
  forge: 'github' | 'forgejo',
  ci: string,
  mergeStatus: string,
) {
  return {
    forge,
    repo: forge === 'github' ? 'alrayyes/app' : 'ryan/infra',
    number,
    title: `PR ${number}`,
    url: `https://example.com/${number}`,
    author: 'someone',
    draft: false,
    ci,
    mergeStatus,
    behind: false,
    labels: [],
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
  };
}

// Every combination below has at least one row, and every pill changes
// something, so each stays offered.
const PRS = [
  pr(1, 'github', 'failure', 'conflicting'),
  { ...pr(2, 'github', 'success', 'blocked'), readyToMerge: true },
  { ...pr(3, 'forgejo', 'failure', 'blocked'), needsReview: true },
  pr(4, 'forgejo', 'success', 'conflicting'),
];

async function open(
  page: Page,
  width = 1280,
  state?: object,
  prs: object[] = PRS,
) {
  await page.setViewportSize({ width, height: 900 });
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
          forges: [forgeHealth('github'), forgeHealth('forgejo')],
          pullRequests: prs,
          issues: [],
          repos: [],
          hiddenDrafts: 0,
        }),
      ),
    }),
  );
  if (state) {
    await page.route('**/api/v1/settings/filter-state', (route) =>
      route.request().method() === 'GET'
        ? route.fulfill({
            status: 200,
            contentType: 'application/json',
            body: JSON.stringify(state),
          })
        : route.continue(),
    );
  }
  await page.goto('/pull-requests.html');
  await expect(page.locator('#pr-rows > .row')).toHaveCount(prs.length);
}

const rows = (page: Page) => page.locator('#pr-rows > .row');

test.describe('pill groups combine (#3734)', () => {
  test('a Forge pick and a CI pick narrow together', async ({ page }) => {
    await open(page);
    await quickPill(page, 'Forgejo').click();
    await expect(rows(page)).toHaveCount(2);
    await quickPill(page, 'Failing').click();
    await expect(rows(page)).toHaveCount(1);
    await expect(rows(page)).toContainText('PR 3');
    await expect(quickPill(page, 'Forgejo')).toHaveAttribute(
      'aria-checked',
      'true',
    );
    await expect(quickPill(page, 'Failing')).toHaveAttribute(
      'aria-checked',
      'true',
    );
  });

  test('CI and Merge combine, and All clears only its own group', async ({
    page,
  }) => {
    await open(page);
    await quickPill(page, 'Failing').click();
    await quickPill(page, 'Conflicting').click();
    await expect(rows(page)).toHaveCount(1);
    await expect(rows(page)).toContainText('PR 1');

    await quickPill(page, 'All', 'ci').click();
    await expect(rows(page)).toHaveCount(2);
    await expect(quickPill(page, 'Conflicting')).toHaveAttribute(
      'aria-checked',
      'true',
    );
  });

  test('on a phone a chip removes one value and Clear filters resets every group', async ({
    page,
  }) => {
    await open(page, 390);
    await page.getByRole('button', { name: /^Filters/ }).click();
    const sheet = page.locator('dialog#filter-sheet');
    await sheet
      .locator('.sheet-pills[data-group="forge"]')
      .getByRole('radio', { name: 'Forgejo' })
      .click();
    await sheet
      .locator('.sheet-pills[data-group="ci"]')
      .getByRole('radio', { name: 'Failing' })
      .click();
    await expect(rows(page)).toHaveCount(1);
    await page.keyboard.press('Escape');

    const chips = page.locator('#active-filters');
    await chips.getByRole('button', { name: /Failing/ }).click();
    await expect(rows(page)).toHaveCount(2);
    await expect(page.getByRole('button', { name: /^Filters/ })).toHaveText(
      /Filters \(1\)/,
    );

    await page.getByRole('button', { name: /^Filters/ }).click();
    await sheet
      .locator('.sheet-pills[data-group="ci"]')
      .getByRole('radio', { name: 'Failing' })
      .click();
    await sheet.getByRole('button', { name: 'Clear filters' }).click();
    await expect(sheet).toBeVisible();
    await expect(rows(page)).toHaveCount(PRS.length);
    for (const group of ['forge', 'ci'] as const)
      await expect(
        sheet
          .locator(`.sheet-pills[data-group="${group}"]`)
          .getByRole('radio', { name: 'All' }),
      ).toHaveAttribute('aria-checked', 'true');
  });

  test('a saved pr.quick is ignored, not moved to a group', async ({
    page,
  }) => {
    await open(page, 1280, { pr: { quick: 'failing' } });
    await expect(quickPill(page, 'Failing')).toHaveAttribute(
      'aria-checked',
      'false',
    );
    await expect(quickPill(page, 'All', 'ci')).toHaveAttribute(
      'aria-checked',
      'true',
    );
  });

  for (const width of [360, 390, 820, 1280]) {
    test(`at ${width}px each group is a labelled group and axe is clean`, async ({
      page,
    }) => {
      await open(page, width);
      if (width < 760) {
        await page.getByRole('button', { name: /^Filters/ }).click();
        const sheet = page.locator('dialog#filter-sheet');
        for (const name of ['Forge', 'CI', 'Merge', 'Review'])
          await expect(
            sheet.getByRole('radiogroup', { name, exact: true }),
          ).toBeVisible();
        await sheet
          .locator('.sheet-pills[data-group="ci"]')
          .getByRole('radio', { name: 'Failing' })
          .click();
        await sheet
          .locator('.sheet-pills[data-group="forge"]')
          .getByRole('radio', { name: 'GitHub' })
          .click();
        await expect(rows(page)).toHaveCount(1);
        await page.keyboard.press('Escape');
        await expect(page.getByRole('button', { name: /^Filters/ })).toHaveText(
          /Filters \(2\)/,
        );
      } else {
        for (const name of ['Forge', 'CI', 'Merge', 'Review'])
          await expect(
            page.getByRole('radiogroup', { name, exact: true }),
          ).toBeVisible();
        await quickPill(page, 'Failing').click();
        await quickPill(page, 'GitHub').click();
        await expect(rows(page)).toHaveCount(1);
        await expect(rows(page)).toContainText('PR 1');
      }
      const results = await new AxeBuilder({ page })
        .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'])
        .analyze();
      expect(results.violations).toEqual([]);
    });
  }
});
