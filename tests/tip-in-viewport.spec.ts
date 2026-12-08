import AxeBuilder from '@axe-core/playwright';
import { expect, type Locator, type Page, type Route } from '@playwright/test';
import { fullDashboard, fullPullRequest } from './server-fields-helper';
import { test } from './server-fixture';

// #6402: the explanation above a waiting button, and the reason under a locked
// one, are anchored to their control's right edge, so beside a control near the
// left of a phone screen they ran off it.

// Armed and behind: after Update branch the chip shares the card's line with
// the Auto-merge toggle, which leaves it narrow and at the left.
const releasePR = fullPullRequest({
  forge: 'github',
  repo: 'alrayyes/forge-dashboard',
  number: 6402,
  kind: 'release',
  title: 'chore(main): release 1.2.3',
  url: 'https://example.com/6402',
  author: 'alrayyes',
  draft: false,
  ci: 'success',
  labels: [{ name: 'autorelease: pending', color: 'ededed' }],
  createdAt: new Date().toISOString(),
  updatedAt: new Date().toISOString(),
  mergeStatus: 'blocked',
  behind: true,
  autoMergeEnabled: true,
  autoMerge: {
    state: 'waiting',
    code: 'behind',
    message: 'Auto-merge is waiting for the branch to be up to date.',
  },
  allowedActions: [
    { action: 'merge' },
    { action: 'close' },
    { action: 'update_branch', primary: true },
    { action: 'cancel_auto_merge' },
  ],
});

// Update branch listed but blocked, so the row draws it locked, with a reason.
const lockedPR = {
  ...releasePR,
  allowedActions: [
    { action: 'merge' },
    { action: 'close' },
    {
      action: 'update_branch',
      blocked: {
        code: 'checks_pending',
        message: 'Wait for the runs to start',
      },
    },
    { action: 'cancel_auto_merge' },
  ],
};

async function open(page: Page, pr: object) {
  await page.route('**/api/v1/dashboard/stream*', (route: Route) =>
    route.abort(),
  );
  await page.route('**/api/v1/dashboard*', (route: Route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify(fullDashboard([pr as typeof releasePR])),
    }),
  );
  await page.route('**/api/v1/pull-requests/update-branch', (route: Route) =>
    route.fulfill({ status: 204 }),
  );
  await page.goto('/releases.html');
  return page.locator('#pr-rows .row').first();
}

async function expectOnScreen(page: Page, tip: Locator) {
  await expect(tip).toHaveCSS('opacity', '1');
  // The viewport, narrowed by every ancestor that clips sideways: the board's
  // card does, and starts further in than the screen's edge.
  await expect
    .poll(() =>
      tip.evaluate((el) => {
        let left = 0;
        let right = document.documentElement.clientWidth;
        for (let a = el.parentElement; a; a = a.parentElement) {
          if (getComputedStyle(a).overflowX === 'visible') continue;
          const clip = a.getBoundingClientRect();
          left = Math.max(left, clip.left);
          right = Math.min(right, clip.right);
        }
        const box = el.getBoundingClientRect();
        return Math.max(left - box.left, box.right - right, 0);
      }),
    )
    .toBe(0);
}

test('an open explanation stays on screen when the phone turns (#6402)', async ({
  page,
}) => {
  await page.setViewportSize({ width: 844, height: 390 });
  const row = await open(page, releasePR);
  await row.getByRole('button', { name: 'Update branch' }).click();
  const chip = row.locator('.wait-chip');
  await chip.focus();
  const tip = chip.getByRole('tooltip');
  await expectOnScreen(page, tip);

  await page.setViewportSize({ width: 390, height: 844 });
  await expect(chip).toBeFocused();
  await expectOnScreen(page, tip);
});

for (const width of [320, 390, 768, 1280]) {
  test.describe(`explanations at ${width}px (#6402)`, () => {
    test.use({ viewport: { width, height: 844 } });

    test("the waiting chip's explanation stays on screen, by its chip", async ({
      page,
    }) => {
      const row = await open(page, releasePR);
      await row.getByRole('button', { name: 'Update branch' }).click();
      const chip = row.locator('.wait-chip');
      await expect(chip).toContainText('Updating branch');
      await chip.focus();
      const tip = chip.getByRole('tooltip');
      await expectOnScreen(page, tip);

      // Still beside its button: the two share some of the same columns.
      const [a, b] = [await chip.boundingBox(), await tip.boundingBox()];
      if (!a || !b) throw new Error('no box');
      expect(b.x).toBeLessThan(a.x + a.width);
      expect(b.x + b.width).toBeGreaterThan(a.x);

      const results = await new AxeBuilder({ page })
        .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
        .analyze();
      expect(results.violations).toEqual([]);
    });

    test("a locked button's reason stays on screen", async ({ page }) => {
      const row = await open(page, lockedPR);
      await row.getByRole('button', { name: 'Update branch' }).focus();
      await expectOnScreen(page, row.locator('.row-action-reason').first());
    });
  });
}
