import AxeBuilder from '@axe-core/playwright';
import { expect, type Page, type Route } from '@playwright/test';
import { actionError } from './action-error-helper';
import { viaActionsDialog } from './actions-dialog-helper';
import { clearPicks, pickOnly } from './label-filter-helper';
import { fullDashboard } from './server-fields-helper';
import { test } from './server-fixture';

// A refused row action shows the row's failure line at once, with Retry, Copy
// error and Dismiss, while its toast is up; the toast then carries only the
// message and Show row. Copy gives the same text before and after the toast
// closes. When the row isn't on the page the toast keeps Retry and Copy.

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

async function open(page: Page, prs: (typeof dependabotPR)[] = [dependabotPR]) {
  const answer = (route: Route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify(fullDashboard(prs)),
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
    // Beside the Behind chip on the row (#7280), no longer in the pop-up.
    start: (row: ReturnType<Page['locator']>) =>
      row.getByRole('button', { name: 'Update branch' }).click(),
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
          // One home for the actions: the row line is up at once with
          // Retry, Copy error and Dismiss; the toast only tells and points.
          const line = row.locator('.row-feedback-line[data-phase="failed"]');

          await expect(line).toBeVisible();
          await expect(
            line.getByRole('button', { name: /^Retry/ }),
          ).toBeVisible();
          await expect(
            line.getByRole('button', { name: /^Dismiss/ }),
          ).toBeVisible();
          const copy = line.getByRole('button', {
            name: 'Copy error',
            exact: true,
          });
          await expect(copy).toBeVisible();
          await expect(
            toast.getByRole('button', { name: 'Show row' }),
          ).toBeVisible();
          await expect(
            toast.getByRole('button', { name: 'Retry' }),
          ).toHaveCount(0);
          await expect(
            toast.getByRole('button', { name: /^Copy/ }),
          ).toHaveCount(0);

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
          await expect(line).toBeVisible();
          await page.evaluate(() => navigator.clipboard.writeText(''));
          await line
            .getByRole('button', { name: /^Copy error|^Copied/ })
            .click();
          expect(
            await page.evaluate(() => navigator.clipboard.readText()),
          ).toBe(during);
        });
      }
    }
  }

  const toastOf = (page: Page) =>
    page.locator('#feedback-toasts .feedback-toast[data-kind="error"]');
  const retryOn = (page: Page) =>
    toastOf(page).getByRole('button', { name: 'Retry' });
  const copyOn = (page: Page) =>
    toastOf(page).getByRole('button', { name: 'Copy error', exact: true });

  // A refusal held back until `release()`, so the row can be moved first.
  async function holdRefusal(page: Page) {
    let release: () => void = () => {};
    const held = new Promise<void>((resolve) => {
      release = resolve;
    });
    await page.route('**/api/v1/pull-requests/update-branch', async (route) => {
      await held;
      await route.fulfill({
        status: 409,
        contentType: 'application/json',
        body: JSON.stringify(REFUSAL),
      });
    });
    return release;
  }

  const two = [
    dependabotPR,
    { ...dependabotPR, number: 245, title: 'Bump bar', author: 'claude' },
  ];

  test('a row filtered out before the refusal lands leaves Retry and Copy error on the toast', async ({
    page,
  }) => {
    const release = await holdRefusal(page);
    const row = await open(page, two);
    await ACTIONS[0].start(row);
    await pickOnly(page, 'author', 'github:claude');
    await expect(page.locator('#pr-rows .row')).toHaveCount(1);
    release();

    await expect(retryOn(page)).toBeVisible();
    await expect(copyOn(page)).toBeVisible();

    // The filter is cleared and the row is back: the toast hands them over.
    await clearPicks(page, 'author');
    await expect(
      page.locator('#pr-rows .row .row-feedback-line[data-phase="failed"]'),
    ).toBeVisible();
    await expect(retryOn(page)).toHaveCount(0);
    await expect(copyOn(page)).toHaveCount(0);
  });

  test('a row filtered out while the toast is up gives Retry and Copy error to the toast', async ({
    page,
  }) => {
    await page.route('**/api/v1/pull-requests/update-branch', (route) =>
      route.fulfill({
        status: 409,
        contentType: 'application/json',
        body: JSON.stringify(REFUSAL),
      }),
    );
    const row = await open(page, two);
    await ACTIONS[0].start(row);
    await expect(toastOf(page)).toBeVisible();
    await expect(retryOn(page)).toHaveCount(0);

    await pickOnly(page, 'author', 'github:claude');
    await expect(retryOn(page)).toBeVisible();
    await expect(copyOn(page)).toBeVisible();
    await page.evaluate(() => navigator.clipboard.writeText(''));
    await copyOn(page).click();
    expect(await page.evaluate(() => navigator.clipboard.readText())).toContain(
      '"status": 409',
    );
  });

  test('a row paged away while the toast is up gives Retry and Copy error to the toast', async ({
    page,
  }) => {
    await page.route('**/api/v1/pull-requests/update-branch', (route) =>
      route.fulfill({
        status: 409,
        contentType: 'application/json',
        body: JSON.stringify(REFUSAL),
      }),
    );
    const many = Array.from({ length: 60 }, (_, i) => ({
      ...dependabotPR,
      number: 300 + i,
      title: `Bump pkg${i}`,
    }));
    const row = await open(page, many);
    await ACTIONS[0].start(row);
    await expect(toastOf(page)).toBeVisible();
    await expect(retryOn(page)).toHaveCount(0);

    await page
      .getByRole('button', { name: 'Next', exact: true })
      .first()
      .click();
    await expect(retryOn(page)).toBeVisible();
    await expect(copyOn(page)).toBeVisible();
  });

  test('a snapshot that drops the row gives Retry and Copy error to the toast', async ({
    page,
  }) => {
    await page.route('**/api/v1/pull-requests/update-branch', (route) =>
      route.fulfill({
        status: 409,
        contentType: 'application/json',
        body: JSON.stringify(REFUSAL),
      }),
    );
    const row = await open(page, two);
    await ACTIONS[0].start(row);
    await expect(toastOf(page)).toBeVisible();
    await expect(retryOn(page)).toHaveCount(0);

    const without = (route: Route) =>
      route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify(fullDashboard([two[1]])),
      });
    await page.route('**/api/v1/dashboard*', without);
    await page.route('**/api/v1/dashboard/refresh*', without);
    await page.getByRole('button', { name: 'Refresh now' }).click();
    await expect(page.locator('#pr-rows .row')).toHaveCount(1);
    await expect(retryOn(page)).toBeVisible();
    await expect(copyOn(page)).toBeVisible();
  });

  test('Dismiss on the row closes the toast and keeps focus on the row', async ({
    page,
  }) => {
    await page.route('**/api/v1/pull-requests/update-branch', (route) =>
      route.fulfill({
        status: 409,
        contentType: 'application/json',
        body: JSON.stringify(REFUSAL),
      }),
    );
    const row = await open(page);
    await ACTIONS[0].start(row);
    await expect(toastOf(page)).toBeVisible();
    await row
      .locator('.row-feedback-line')
      .getByRole('button', { name: /^Dismiss/ })
      .click();
    await expect(toastOf(page)).toHaveCount(0);
    await expect(row.locator('.row-feedback-line')).toHaveCount(0);
    await expect(row).toBeFocused();
  });

  test('Retry on the toast, with the row gone, leaves focus somewhere usable', async ({
    page,
  }) => {
    const release = await holdRefusal(page);
    const row = await open(page, two);
    await ACTIONS[0].start(row);
    await pickOnly(page, 'author', 'github:claude');
    release();
    // The Retry goes out again and is refused again, which raises a new toast.
    // Hold that answer, so the toast being gone is a state that stays, not a
    // gap a slow runner can miss (#6762).
    const releaseRetry = await holdRefusal(page);
    await retryOn(page).click();
    await expect(toastOf(page)).toHaveCount(0);
    expect(await page.evaluate(() => document.activeElement?.tagName)).not.toBe(
      'BODY',
    );
    releaseRetry();
  });
});
