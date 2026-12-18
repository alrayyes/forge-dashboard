import AxeBuilder from '@axe-core/playwright';
import { expect, type Locator, type Page, type Route } from '@playwright/test';
import { fullDashboard, fullPullRequest } from './server-fields-helper';
import { test } from './server-fixture';

// #6402: the explanation above a waiting button, and the reason under a locked
// one, are anchored to their control's right edge, so beside a control near the
// left of a phone screen they ran off it.

// Armed and behind: after Update branch the chip shares the card's line with
// the Auto-merge switch, which leaves it narrow and at the left.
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

async function open(page: Page, ...prs: object[]) {
  await page.route('**/api/v1/dashboard/stream*', (route: Route) =>
    route.abort(),
  );
  await page.route('**/api/v1/dashboard*', (route: Route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify(fullDashboard(prs as (typeof releasePR)[])),
    }),
  );
  await page.route('**/api/v1/pull-requests/update-branch', (route: Route) =>
    route.fulfill({ status: 204 }),
  );
  await page.goto('/releases.html');
  return page.locator('#pr-rows .row').first();
}

async function expectOnScreen(tip: Locator) {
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
  await expectOnScreen(tip);

  await page.setViewportSize({ width: 390, height: 844 });
  await expect(chip).toBeFocused();
  await expectOnScreen(tip);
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
      await expectOnScreen(tip);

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

    test("a locked Merge's reason opens from its info button, on screen (#5883)", async ({
      page,
    }) => {
      const mergeLocked = {
        ...releasePR,
        autoMergeEnabled: false,
        autoMerge: undefined,
        behind: false,
        allowedActions: [
          {
            action: 'merge',
            blocked: { code: 'other', message: 'Two checks are still running' },
          },
        ],
      };
      const row = await open(page, mergeLocked);
      const merge = row.getByRole('button', { name: 'Merge', exact: true });
      const info = row.getByRole('button', { name: 'Why Merge is locked' });
      await expect(merge).toHaveAttribute('aria-disabled', 'true');
      await expect(merge).toHaveAccessibleDescription(
        'Two checks are still running',
      );

      // Nothing opens on hover.
      await info.hover();
      await expect(info).toHaveAttribute('aria-expanded', 'false');

      await info.click();
      await expect(info).toHaveAttribute('aria-expanded', 'true');
      const words = row.getByRole('status').filter({
        hasText: 'Two checks are still running',
      });
      await expectOnScreen(words);
      if (width <= 760) {
        const [bar, box] = [
          await row.locator('.row-action-bar').boundingBox(),
          await words.boundingBox(),
        ];
        if (!bar || !box) throw new Error('no box');
        expect(Math.abs(box.x - bar.x)).toBeLessThanOrEqual(1);
        const target = await info.boundingBox();
        expect(target?.width).toBeGreaterThanOrEqual(44);
        expect(target?.height).toBeGreaterThanOrEqual(44);
      }
      const results = await new AxeBuilder({ page })
        .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
        .analyze();
      expect(results.violations).toEqual([]);

      await page.keyboard.press('Escape');
      await expect(info).toHaveAttribute('aria-expanded', 'false');
      await expect(info).toBeFocused();
    });

    test("a locked Update branch's reason opens from its info button, on screen (#5883)", async ({
      page,
    }) => {
      const row = await open(page, lockedPR);
      const update = row.getByRole('button', {
        name: 'Update branch',
        exact: true,
      });
      const info = row.getByRole('button', {
        name: 'Why Update branch is locked',
        exact: true,
      });
      await expect(update).toHaveAccessibleDescription(
        'Wait for the runs to start',
      );
      await update.hover();
      await expect(info).toHaveAttribute('aria-expanded', 'false');

      await info.click();
      await expectOnScreen(
        row
          .getByRole('status')
          .filter({ hasText: 'Wait for the runs to start' }),
      );
      const results = await new AxeBuilder({ page })
        .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
        .analyze();
      expect(results.violations).toEqual([]);
    });
  });
}

// #6408: the board's card cut the reason off under the last row, and the next
// row's button painted over it above that.

/** Points across the reason where something else is drawn, or nothing is. */
async function expectUncovered(reason: Locator) {
  await reason.scrollIntoViewIfNeeded();
  await expect
    .poll(() =>
      reason.evaluate((el: HTMLElement) => {
        const box = el.getBoundingClientRect();
        let missed = 0;
        for (const fx of [0.05, 0.25, 0.5, 0.75, 0.95]) {
          for (const fy of [0.1, 0.5, 0.9]) {
            const hit = document.elementFromPoint(
              box.left + box.width * fx,
              box.top + box.height * fy,
            );
            if (!hit || !el.contains(hit)) missed++;
          }
        }
        return missed;
      }),
    )
    .toBe(0);
}

for (const width of [390, 768, 1280]) {
  test.describe(`a locked button's reason at ${width}px (#6408)`, () => {
    test.use({ viewport: { width, height: 844 } });

    // Long enough to reach past its own row.
    const longLock = {
      ...lockedPR,
      allowedActions: lockedPR.allowedActions.map((a) =>
        'blocked' in a
          ? {
              ...a,
              blocked: {
                code: 'checks_pending',
                message:
                  'Wait for the runs to start before updating the branch, ' +
                  'since the forge has not reported any of them for this head yet.',
              },
            }
          : a,
      ),
    };
    const second = {
      ...longLock,
      number: 6408,
      url: 'https://example.com/6408',
    };

    for (const [name, index] of [
      ['paints over the row below', 0],
      ['is whole under the last row', 1],
    ] as const) {
      test(`it ${name}`, async ({ page }) => {
        await open(page, longLock, second);
        const row = page.locator('#pr-rows .row').nth(index);
        await row
          .getByRole('button', {
            name: 'Why Update branch is locked',
            exact: true,
          })
          .click();
        await expectUncovered(row.locator('.info-text'));

        // Lifting the card's clip must not make the page scroll sideways.
        expect(
          await page.evaluate(
            () =>
              document.documentElement.scrollWidth -
              document.documentElement.clientWidth,
          ),
        ).toBe(0);

        const results = await new AxeBuilder({ page })
          .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
          .analyze();
        expect(results.violations).toEqual([]);
      });
    }
  });
}
