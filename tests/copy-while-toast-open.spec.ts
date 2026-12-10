import AxeBuilder from '@axe-core/playwright';
import { expect, type Page, type Route } from '@playwright/test';
import { actionError } from './action-error-helper';
import { viaActionsDialog } from './actions-dialog-helper';
import { fullDashboard } from './server-fields-helper';
import { test } from './server-fixture';

// A refused row action offers Copy error on the row while its toast is still
// up, and copies the same text before and after the toast closes. The
// sentence still shows once: the row's Copy sits alone while the toast says
// it, and the row's line returns whole when the toast goes.

const REPO = 'alrayyes/obsidian';
const REFUSAL = actionError({
  error: 'github: PUT /repos/alrayyes/obsidian/pulls/244/update-branch: 409',
  code: 'unknown',
});

const dependabotPR = {
  forge: 'github',
  kind: 'dependency',
  repo: REPO,
  number: 244,
  title: 'Bump foo from 1.0.0 to 2.0.0',
  url: 'https://example.com/244',
  author: 'dependabot[bot]',
  draft: false,
  ci: 'success',
  labels: [],
  createdAt: new Date().toISOString(),
  updatedAt: new Date().toISOString(),
  mergeStatus: 'mergeable',
  behind: true,
  allowedActions: [
    { action: 'merge' },
    { action: 'close' },
    { action: 'update_branch' },
  ],
};

async function open(page: Page) {
  const answer = (route: Route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify(fullDashboard([dependabotPR])),
    });
  await page.route('**/api/v1/dashboard/stream*', (r: Route) => r.abort());
  await page.route('**/api/v1/dashboard*', answer);
  await page.route('**/api/v1/dashboard/refresh*', answer);
  await page.goto('/bots.html');
  const row = page.locator('#pr-rows .row').first();
  await expect(row).toBeVisible();
  return row;
}

const ACTIONS = [
  {
    name: 'Update branch',
    endpoint: 'update-branch',
    start: (row: ReturnType<Page['locator']>) =>
      viaActionsDialog(row, async (footer) => {
        await footer.getByRole('button', { name: 'Update branch' }).click();
      }),
  },
  {
    name: 'Merge',
    endpoint: 'merge',
    start: (row: ReturnType<Page['locator']>) =>
      viaActionsDialog(row, async (footer) => {
        await footer
          .getByRole('button', { name: 'Merge', exact: true })
          .click();
        await footer.getByRole('button', { name: 'Confirm merge?' }).click();
      }),
  },
  {
    name: 'Close',
    endpoint: 'close',
    start: (row: ReturnType<Page['locator']>) =>
      viaActionsDialog(row, async (footer) => {
        await footer
          .getByRole('button', { name: 'Close pull request', exact: true })
          .click();
        await footer
          .getByRole('button', { name: 'Confirm close pull request?' })
          .click();
      }),
  },
];

test.describe('Copy error while the failure toast is open', () => {
  test.beforeEach(async ({ context }) => {
    await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  });

  for (const scheme of ['light', 'dark'] as const) {
    for (const width of [390, 1280]) {
      for (const a of ACTIONS) {
        test(`${a.name}, ${scheme}, ${width}px: Copy error on the row with the toast up, same text after, sentence once`, async ({
          page,
        }) => {
          await page.setViewportSize({ width, height: 900 });
          await page.emulateMedia({ colorScheme: scheme });
          await page.route(
            `**/api/v1/pull-requests/${a.endpoint}`,
            (route: Route) =>
              route.fulfill({
                status: 409,
                contentType: 'application/json',
                body: JSON.stringify(REFUSAL),
              }),
          );
          const row = await open(page);
          await a.start(row);

          const toast = page.locator(
            '#feedback-toasts .feedback-toast[data-kind="error"]',
          );
          await expect(toast).toBeVisible();
          const copy = row.getByRole('button', {
            name: 'Copy error',
            exact: true,
          });
          await expect(copy).toBeVisible();
          // The sentence shows once: the row's own copy of it stays hidden.
          await expect(row.locator('.row-feedback-text')).toBeHidden();

          expect(
            (
              await new AxeBuilder({ page })
                .include('#pr-rows')
                .include('#feedback-toasts')
                .analyze()
            ).violations,
          ).toEqual([]);

          await copy.click();
          const during = await page.evaluate(() =>
            navigator.clipboard.readText(),
          );
          expect(during).toContain('"status": 409');

          await toast.getByRole('button', { name: /^Dismiss/ }).click();
          await expect(toast).toHaveCount(0);
          await expect(row.locator('.row-feedback-text')).toBeVisible();
          const after = row.getByRole('button', {
            name: /^Copy error|^Copied/,
          });
          await expect(after).toHaveCount(1);
          await page.evaluate(() => navigator.clipboard.writeText(''));
          await after.click();
          expect(
            await page.evaluate(() => navigator.clipboard.readText()),
          ).toBe(during);
        });
      }
    }
  }
});
