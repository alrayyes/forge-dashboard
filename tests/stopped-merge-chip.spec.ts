import AxeBuilder from '@axe-core/playwright';
import { expect, type Page, type Route } from '@playwright/test';
import { dashboardBody } from './dashboard-body-helper';
import { forgeHealth } from './forge-health-helper';
import { test } from './server-fixture';

// #6482: a stopped auto-merge is a chip in the merge-state slot, with the
// forge's reason as text beside it, and the Auto-merge switch keeps its fixed
// label and is described by that reason. A failing check or a conflict is not a
// Stopped chip: the CI pill and the Conflict chip say those.
//
// Why no lower layer can catch this: the chip's text and the switch's
// description are proved by component tests, but whether the chip is visible,
// readable in dark and forced colours, and clear of the CI pill at each width
// only shows in a real layout.

const REASON = 'The forge refused the merge.';
// The page swaps "the forge" for the forge's own name.
const SHOWN = 'GitHub refused the merge.';

const pr = (autoMerge: object, extra: object = {}) => ({
  forge: 'github',
  repo: 'alrayyes/forge-dashboard',
  number: 42,
  title: 'chore(deps): bump a library',
  url: 'https://example.com/42',
  author: 'claude',
  draft: false,
  ci: 'success',
  checks: { passed: 13, running: 0, waiting: 0, failed: 0 },
  labels: [],
  createdAt: new Date().toISOString(),
  updatedAt: new Date().toISOString(),
  mergeStatus: 'mergeable',
  behind: false,
  autoMergeEnabled: true,
  autoMerge,
  allowedActions: [
    { action: 'merge', primary: true },
    { action: 'close' },
    { action: 'cancel_auto_merge' },
  ],
  ...extra,
});

const REFUSED = pr({
  state: 'stopped',
  code: 'merge_refused',
  message: REASON,
});

async function open(page: Page, width: number, mock: object) {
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
          pullRequests: [mock],
          issues: [],
          repos: [],
          hiddenDrafts: 0,
        }),
      ),
    }),
  );
  await page.goto('/pull-requests.html');
  await expect(page.locator('#pr-rows > .row')).toHaveCount(1);
}

const row = (page: Page) => page.locator('#pr-rows > .row').first();

for (const scheme of ['light', 'dark'] as const) {
  for (const width of [390, 768, 1280]) {
    test.describe(`${scheme} at ${width}px`, () => {
      test.use({ colorScheme: scheme });

      test('a refused merge is a Stopped chip with its reason as text, and axe is clean', async ({
        page,
      }) => {
        await open(page, width, REFUSED);
        const chip = row(page).locator('.merge-pill.stopped');
        await expect(chip).toBeVisible();
        await expect(chip).toHaveText('Stopped');
        await expect(row(page).locator('.merge-where')).toHaveText(SHOWN);
        await expect(row(page).locator('.wait-chip')).toHaveCount(0);
        await expect(row(page).locator('.auto-merge-status')).toHaveCount(0);
        // Clear of the CI pill, and the row does not scroll sideways.
        const ci = await row(page).locator('.ci-pill').boundingBox();
        const box = await chip.boundingBox();
        const apart =
          box!.x >= ci!.x + ci!.width - 1 || box!.y >= ci!.y + ci!.height - 1;
        expect(apart, 'the chip does not lie over the CI pill').toBe(true);
        expect(
          await page.evaluate(() => document.documentElement.scrollWidth),
        ).toBeLessThanOrEqual(width);
        const results = await new AxeBuilder({ page })
          .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
          .analyze();
        expect(results.violations).toEqual([]);
      });
    });
  }
}

test('the Auto-merge switch keeps its label and is described by the reason', async ({
  page,
}) => {
  await open(page, 1280, REFUSED);
  const toggle = row(page).getByRole('switch', {
    name: 'Auto-merge',
    exact: true,
    checked: true,
  });
  await expect(toggle).toHaveAccessibleDescription(SHOWN);
  const id = await toggle.getAttribute('aria-describedby');
  await expect(row(page).locator(`[id="${id}"]`)).toHaveText(SHOWN);
});

test.describe('forced colours', () => {
  test.use({ colorScheme: 'light' });
  test('the chip is drawn and axe is clean', async ({ page }) => {
    await page.emulateMedia({ forcedColors: 'active' });
    await open(page, 1280, REFUSED);
    await expect(row(page).locator('.merge-pill.stopped')).toBeVisible();
    const results = await new AxeBuilder({ page })
      .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
      .analyze();
    expect(results.violations).toEqual([]);
  });
});

for (const [name, mock] of [
  [
    'a failing check',
    pr(
      {
        state: 'stopped',
        code: 'checks_failing',
        message: 'Auto-merge stopped: a check failed.',
      },
      {
        ci: 'failure',
        checks: { passed: 11, running: 0, waiting: 0, failed: 2 },
      },
    ),
  ],
  [
    'a conflict',
    pr(
      {
        state: 'stopped',
        code: 'conflict',
        message: 'Auto-merge stopped: conflicts with the base branch.',
      },
      { mergeStatus: 'conflicting', conflictConfirmed: true },
    ),
  ],
] as const) {
  test(`${name} is not a Stopped chip`, async ({ page }) => {
    await open(page, 1280, mock);
    await expect(row(page).locator('.merge-pill.stopped')).toHaveCount(0);
    await expect(row(page)).not.toContainText('Stopped');
  });
}

// #7182: a forge gets one try at a scheduled merge, so the server reports one
// it never ran as stopped. The row must say so and still offer Merge.
for (const width of [390, 1280]) {
  test(`a scheduled merge the forge never ran says so and offers Merge at ${width}px`, async ({
    page,
  }) => {
    await open(
      page,
      width,
      pr(
        {
          state: 'stopped',
          code: 'forge_has_not_merged',
          message:
            "Auto-merge hasn't happened: checks passed, but the forge hasn't merged it.",
        },
        {
          forge: 'forgejo',
          autoMergeHeldBy: 'forge',
          autoMergeManager: 'forge',
        },
      ),
    );
    await expect(row(page).locator('.merge-pill.stopped')).toBeVisible();
    await expect(row(page).locator('.merge-where')).toHaveText(
      "Auto-merge hasn't happened: checks passed, but Forgejo hasn't merged it.",
    );
    await expect(
      row(page).getByRole('button', { name: 'Merge', exact: true }),
    ).toBeEnabled();
    await expect(row(page).getByText('Merging')).toHaveCount(0);
    await expect(
      row(page).getByRole('switch', { name: 'Auto-merge', checked: true }),
    ).toBeVisible();
    // Merge follows the Cancel switch, so there is no second switch (#5886).
    await expect(
      row(page).getByRole('switch', { name: 'Auto-update' }),
    ).toHaveCount(0);
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth),
    ).toBeLessThanOrEqual(width);
  });
}
