import AxeBuilder from '@axe-core/playwright';
import { expect, type Page, type Route } from '@playwright/test';
import { moreActions, openActionsDialog } from './actions-dialog-helper';
import { forgeHealth } from './forge-health-helper';
import { fullDashboard } from './server-fields-helper';
import { test } from './server-fixture';

// The dialog's ⋯ menu with its longest content: a locked item with a long
// reason. It stays inside the screen at phone, tablet and desktop widths, and
// the reason is read once, as the item's description.

const REASON =
  'Renovate cannot be asked to rebase here because its rebase limit for this repository has been reached';
const AXE_TAGS = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'];

const pr = {
  forge: 'forgejo',
  repo: 'alrayyes/forge-dashboard',
  number: 42,
  title: 'Update dependency some-package to v1.0.1',
  url: 'https://example.com/42',
  author: 'renovate[bot]',
  draft: false,
  ci: 'success',
  labels: [],
  createdAt: new Date().toISOString(),
  updatedAt: new Date().toISOString(),
  mergeStatus: 'blocked',
  behind: true,
  kind: 'dependency',
  allowedActions: [
    {
      action: 'bot_rebase',
      blocked: { code: 'renovate_unavailable', message: REASON },
    },
    { action: 'close' },
  ],
};

async function open(page: Page) {
  await page.route('**/api/v1/dashboard/stream*', (route: Route) =>
    route.abort(),
  );
  await page.route('**/api/v1/dashboard*', (route: Route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        ...fullDashboard([pr]),
        forges: [forgeHealth('forgejo')],
      }),
    }),
  );
  await page.goto('/bots.html');
  const dialog = await openActionsDialog(page.locator('#pr-rows .row').first());
  await moreActions(page).click();
  return dialog;
}

for (const [name, width, height] of [
  ['phone', 390, 844],
  ['tablet', 768, 1024],
  ['desktop', 1280, 800],
] as const) {
  test(`the menu with the longest reason sits inside the ${name} screen`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height });
    await open(page);
    const list = page.getByRole('menu', { name: 'More actions' });
    await expect(list).toBeVisible();

    const box = await list.boundingBox();
    if (!box) throw new Error('the menu has no box');
    expect(box.x).toBeGreaterThanOrEqual(0);
    expect(box.x + box.width).toBeLessThanOrEqual(width);
    // Nothing clips it: the element near each corner is the menu's own.
    for (const [x, y] of [
      [box.x + 12, box.y + 12],
      [box.x + box.width - 12, box.y + box.height - 12],
    ] as const) {
      expect(
        await page.evaluate(
          ([px, py]) =>
            !!document.elementFromPoint(px, py)?.closest('.actions-menu-list'),
          [x, y] as const,
        ),
      ).toBe(true);
    }
  });
}

test('a locked item reads its reason once, and the menu passes axe', async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await open(page);
  const item = page.getByRole('menuitem', { name: 'Renovate: Rebase' });
  // Matches by name: the reason is not part of it.
  await expect(item).toHaveAttribute('aria-disabled', 'true');
  await expect(item).toHaveAccessibleName('Renovate: Rebase');
  await expect(item).toHaveAccessibleDescription(REASON);
  expect(
    (await new AxeBuilder({ page }).withTags(AXE_TAGS).analyze()).violations,
  ).toEqual([]);
});
