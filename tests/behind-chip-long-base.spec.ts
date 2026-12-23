import AxeBuilder from '@axe-core/playwright';
import { expect, type Page, type Route } from '@playwright/test';
import { dashboardBody } from './dashboard-body-helper';
import { fullDashboard } from './server-fields-helper';
import { test } from './server-fixture';

// A pull request stacked on a branch with a long name keeps its "Behind <base>"
// chip on one line: the label ends in an ellipsis, the full words stay in the
// hidden text and the title, and Update keeps its label and its 44px target on
// a phone. Mocks /api/v1/dashboard only. No lower layer can see a wrapped box.
// https://github.com/alrayyes/forge-dashboard/issues/8383

const BASE = 'release/2099-invented-stacking-base-0001';

function pr() {
  return {
    forge: 'github',
    repo: 'example/app',
    number: 7,
    title: 'Stacked change',
    url: 'https://example.com/pull/7',
    author: 'claude',
    draft: false,
    ci: 'success',
    labels: [],
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
    mergeStatus: 'blocked',
    behind: true,
    kind: 'regular',
    baseBranch: BASE,
    allowedActions: [{ action: 'close' }, { action: 'update_branch' }],
  };
}

async function open(page: Page, width: number, scheme: 'light' | 'dark') {
  await page.emulateMedia({ colorScheme: scheme });
  await page.setViewportSize({ width, height: 800 });
  await page.route('**/api/v1/dashboard/stream*', (route: Route) =>
    route.abort(),
  );
  await page.route('**/api/v1/dashboard*', (route: Route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify(dashboardBody(fullDashboard([pr()]))),
    }),
  );
  await page.goto('/pull-requests.html');
  await expect(page.locator('#pr-rows > .row')).toHaveCount(1);
}

for (const scheme of ['light', 'dark'] as const) {
  for (const width of [390, 768, 1280]) {
    test(`a long base name keeps the Behind chip on one line at ${width}px, ${scheme} (#8383)`, async ({
      page,
    }) => {
      await open(page, width, scheme);
      const row = page.locator('#pr-rows > .row').first();
      const chip = row.locator('.merge-pill.behind');
      const label = chip.locator('.merge-label');
      const update = row.getByRole('button', { name: 'Update branch' });
      await expect(chip).toBeVisible();
      await expect(label).toHaveText(`Behind ${BASE}`);

      // One line: the chip is no taller than the Update button beside it.
      await expect
        .poll(async () => {
          const c = await chip.boundingBox();
          const u = await update.boundingBox();
          return !!c && !!u && c.height <= 44 && c.height <= u.height + 1;
        })
        .toBe(true);

      // The label gives up its tail, not its place.
      await expect(label).toHaveCSS('text-overflow', 'ellipsis');
      await expect(label).toHaveCSS('white-space', 'nowrap');

      // The full words stay for a screen reader and a hover.
      await expect(chip).toHaveAttribute('title', `Behind ${BASE}`);
      await expect(
        row.locator('.sr-only').filter({ hasText: BASE }),
      ).toHaveCount(1);

      // Update keeps its words and a 44px target on a phone.
      await expect(update).toHaveText(/Update/);
      const box = await update.boundingBox();
      expect(box?.height ?? 0).toBeGreaterThanOrEqual(width <= 760 ? 44 : 30);
      await expect
        .poll(() => update.evaluate((el) => el.scrollWidth <= el.clientWidth))
        .toBe(true);

      const axe = await new AxeBuilder({ page })
        .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
        .analyze();
      expect(axe.violations).toEqual([]);
    });
  }
}
