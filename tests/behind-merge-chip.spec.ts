import AxeBuilder from '@axe-core/playwright';
import { expect, type Page, type Route } from '@playwright/test';
import { dashboardBody } from './dashboard-body-helper';
import { forgeHealth } from './forge-health-helper';
import { test } from './server-fixture';

// #4578: a pull request behind its base is one "Behind <base>" chip beside the
// CI pill, with Update branch in the action column and no boxed note under the
// title. The longer words are visually hidden text, never a hover.
//
// Why no lower layer can catch this: the chip's text is proved by bun and
// component tests, but that the title cell stays one line tall, that the chip
// clears the CI pill and that Update branch lines up with it only show in a
// real layout at each width.

const pr = (extra: object = {}) => ({
  forge: 'github',
  repo: 'alrayyes/forge-dashboard',
  number: 42,
  title: 'feat: a change that is behind its base branch',
  url: 'https://example.com/42',
  author: 'claude',
  draft: false,
  ci: 'failure',
  checks: { passed: 11, running: 0, waiting: 0, failed: 2 },
  labels: [],
  createdAt: new Date().toISOString(),
  updatedAt: new Date().toISOString(),
  mergeStatus: 'mergeable',
  behind: true,
  outOfDate: true,
  baseBranch: 'main',
  status: {
    code: 'behind',
    message: 'Behind the base branch',
    next: 'Bring it up to date to unlock Merge',
    action: 'update_branch',
  },
  allowedActions: [
    { action: 'update_branch', primary: true },
    { action: 'merge', blocked: { code: 'behind', message: 'Behind.' } },
    { action: 'close' },
  ],
  ...extra,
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
          forges: [forgeHealth('github')],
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

      test('behind is one chip beside the CI pill, with no boxed note, and axe is clean', async ({
        page,
      }) => {
        await open(page, width, pr());
        const chip = row(page).locator('.merge-pill.behind');
        await expect(chip).toBeVisible();
        await expect(chip).toHaveText('Behind main');
        await expect(row(page).locator('.status-area')).toHaveCount(0);
        await expect(row(page)).not.toContainText('Behind the base branch');
        await expect(row(page).locator('.attr-chip.behind')).toHaveCount(0);
        // The explanation is real text for a screen reader.
        await expect(
          row(page).locator('.sr-only').filter({
            hasText: 'Behind main. Bring it up to date to unlock Merge.',
          }),
        ).toHaveCount(1);
        // Clear of the CI pill, and the row does not scroll sideways.
        const ci = await row(page).locator('.ci-pill').boundingBox();
        const box = await chip.boundingBox();
        const apart =
          box!.x >= ci!.x + ci!.width - 1 || box!.y >= ci!.y + ci!.height - 1;
        expect(apart, 'the chip does not lie over the CI pill').toBe(true);
        expect(
          await page.evaluate(() => document.documentElement.scrollWidth),
        ).toBeLessThanOrEqual(width);
        // Update branch is the action, in the action column.
        await expect(
          row(page).getByRole('button', { name: /Update branch/ }),
        ).toBeVisible();
        const results = await new AxeBuilder({ page })
          .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
          .analyze();
        expect(results.violations).toEqual([]);
      });
    });
  }
}

test('a behind pull request keeps its row no taller than a plain one at 1280', async ({
  page,
}) => {
  await open(
    page,
    1280,
    pr({
      ci: 'success',
      checks: { passed: 13, running: 0, waiting: 0, failed: 0 },
    }),
  );
  const behind = (await row(page).boundingBox())!.height;
  await open(
    page,
    1280,
    pr({
      ci: 'success',
      checks: { passed: 13, running: 0, waiting: 0, failed: 0 },
      behind: false,
      outOfDate: false,
      status: null,
      allowedActions: [{ action: 'merge', primary: true }],
    }),
  );
  const plain = (await row(page).boundingBox())!.height;
  expect(behind).toBeLessThanOrEqual(plain + 2);
});

test('an empty base branch reads "Behind base", never a blank', async ({
  page,
}) => {
  await open(page, 1280, pr({ baseBranch: '' }));
  await expect(row(page).locator('.merge-pill.behind')).toHaveText(
    'Behind base',
  );
});

test('a conflict outranks behind: one chip, no Behind', async ({ page }) => {
  await open(
    page,
    1280,
    pr({
      mergeStatus: 'conflicting',
      conflictConfirmed: true,
      status: { code: 'conflict', message: 'Merge conflict' },
    }),
  );
  await expect(row(page).locator('.merge-pill.behind')).toHaveCount(0);
});

test.describe('forced colours', () => {
  test.use({ colorScheme: 'light' });
  test('the chip is drawn and axe is clean', async ({ page }) => {
    await page.emulateMedia({ forcedColors: 'active' });
    await open(page, 1280, pr());
    await expect(row(page).locator('.merge-pill.behind')).toBeVisible();
    const results = await new AxeBuilder({ page })
      .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
      .analyze();
    expect(results.violations).toEqual([]);
  });
});
