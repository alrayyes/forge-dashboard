import AxeBuilder from '@axe-core/playwright';
import { expect, type Page, type Route } from '@playwright/test';
import {
  actionsFooter,
  moreActions,
  openActionsDialog,
} from './actions-dialog-helper';
import { serveChecks } from './checks-feed-helper';
import { PIPELINE } from './ci-pill-name-helper';
import { dashboardBody } from './dashboard-body-helper';
import { forgeHealth } from './forge-health-helper';
import { test } from './server-fixture';

function makePR(overrides: Record<string, unknown> = {}) {
  return {
    forge: 'github',
    repo: 'alrayyes/forge-dashboard',
    number: 42,
    title: 'A pull request',
    url: 'https://example.com/42',
    author: 'ryankes',
    draft: false,
    ci: 'success',
    labels: [],
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
    mergeStatus: 'blocked',
    behind: false,
    ...overrides,
  };
}

function mockDashboard(page: Page, pr: unknown) {
  return page.route('**/api/v1/dashboard*', (route: Route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify(
        dashboardBody({
          generatedAt: new Date().toISOString(),
          forges: [forgeHealth('github')],
          pullRequests: [pr],
          issues: [],
        }),
      ),
    }),
  );
}

// The failing job the row's Failed pill is drawn from: the row reads the jobs
// it watches, so a list that passed would turn the pill to Passed.
function mockChecks(page: Page) {
  return serveChecks(page, () => [
    {
      name: 'build',
      status: 'completed',
      conclusion: 'failure',
      url: 'https://x.test/1',
    },
  ]);
}

test.describe('CI pill opens the pipeline (#1139)', () => {
  test.beforeEach(async ({ page }) => {
    // The live stream would push the server's own, newer snapshot over the
    // mock, and the page drops the older one as stale.
    await page.route('**/api/v1/dashboard/stream*', (route) => route.abort());
  });

  test('the pill is a button naming the status and the destination, and opens the panel', async ({
    page,
  }) => {
    await mockDashboard(page, makePR({ ci: 'failure' }));
    await mockChecks(page);
    await page.goto('/pull-requests.html');

    const row = page.locator('#pr-rows .row').first();
    const pill = row.getByRole('button', PIPELINE);
    await expect(pill).toBeVisible();
    await expect(pill).toHaveAccessibleName('Failed 1 of 1 check failed');
    await expect(pill).toHaveAccessibleDescription('Open pipeline');
    await expect(
      row.getByRole('button', { name: /View pipeline/ }),
    ).toHaveCount(0);
    const box = await pill.boundingBox();
    expect(box?.height).toBeGreaterThanOrEqual(24);

    await pill.click();
    await expect(
      page.getByRole('dialog', { name: 'Pipeline checks' }),
    ).toBeVisible();
  });

  test('the pill opens the panel from the keyboard and focus returns to it', async ({
    page,
  }) => {
    await mockDashboard(page, makePR());
    await mockChecks(page);
    await page.goto('/pull-requests.html');

    const pill = page
      .locator('#pr-rows .row')
      .first()
      .getByRole('button', PIPELINE);
    await pill.focus();
    await page.keyboard.press('Enter');
    const dialog = page.getByRole('dialog', { name: 'Pipeline checks' });
    await expect(dialog).toBeVisible();
    await expect(
      await new AxeBuilder({ page })
        .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
        .analyze()
        .then((r) => r.violations),
    ).toEqual([]);
    await page.keyboard.press('Escape');
    await expect(dialog).toBeHidden();
    await expect(pill).toBeFocused();
  });

  // Every row offers Hide (#841), so Close is no longer alone: it sits in the
  // row's dialog with the two Hide items.
  test('Close sits in the dialog footer, with Hide in the ⋯ menu', async ({
    page,
  }) => {
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await mockDashboard(
      page,
      makePR({ allowedActions: [{ action: 'merge' }, { action: 'close' }] }),
    );
    await page.goto('/pull-requests.html');
    const row = page.locator('#pr-rows .row').first();
    const footer = actionsFooter(await openActionsDialog(row));
    await moreActions(page).click();
    await expect(
      page.getByRole('menuitem', { name: 'Hide this pull request' }),
    ).toBeVisible();
    await page.keyboard.press('Escape');
    await footer
      .getByRole('button', { name: 'Close pull request', exact: true })
      .click();
    await expect(
      footer.getByRole('button', { name: /Confirm close/ }),
    ).toBeVisible();
    await expect(
      await new AxeBuilder({ page })
        .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
        .analyze()
        .then((r) => r.violations),
    ).toEqual([]);
  });

  test('a bot row offers two or more extra actions in its dialog', async ({
    page,
  }) => {
    await mockDashboard(page, makePR({ author: 'dependabot' }));
    // Bot pull requests are on the Bots page, not the main list (#1192).
    await page.goto('/bots.html');
    const row = page.locator('#pr-rows .row').first();
    const footer = actionsFooter(await openActionsDialog(row));
    expect(
      await footer.locator('.details-actions').getByRole('button').count(),
    ).toBeGreaterThanOrEqual(2);
    await expect(
      await new AxeBuilder({ page })
        .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
        .analyze()
        .then((r) => r.violations),
    ).toEqual([]);
  });
});
