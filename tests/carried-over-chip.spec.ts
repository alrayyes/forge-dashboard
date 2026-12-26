import AxeBuilder from '@axe-core/playwright';
import { expect, type Page, type Route } from '@playwright/test';
import { forgeHealth } from './forge-health-helper';
import { fullDashboard } from './server-fields-helper';
import { test } from './server-fixture';

// #6880: a row carried over from earlier data draws one neutral chip,
// "Waiting for the forge" with "Earlier data", in place of the marker.
//
// Why no lower layer can catch this: a component test proves what the chip
// holds, but whether it is visible, readable in dark and forced colours, inside
// the row at each width, and still describes the title button only shows in
// the assembled page.

const STALE = {
  code: 'forge_unreachable',
  message: "The forge isn't answering yet, so this may be an earlier answer.",
};
const WHY =
  "This may be an earlier answer, shown because the forge hadn't answered. No action can run on this row until it updates.";

const pr = (number: number, over: Record<string, unknown> = {}) => ({
  forge: 'github',
  repo: 'alrayyes/demo',
  number,
  title: `Pull request ${number}`,
  url: `https://example.com/${number}`,
  author: 'claude',
  draft: false,
  ci: 'success',
  labels: [],
  createdAt: new Date().toISOString(),
  updatedAt: new Date(Date.now() - number * 1000).toISOString(),
  mergeStatus: 'blocked',
  behind: false,
  kind: 'regular',
  status: STALE,
  allowedActions: [{ action: 'merge', blocked: STALE }],
  ...over,
});

// A row with a queued action keeps that chip and its Cancel.
const QUEUED = {
  id: 'queued-3',
  action: 'update_branch',
  forge: 'github',
  fullName: 'alrayyes/demo',
  number: 3,
  status: 'queued',
  runAt: new Date(Date.now() + 30 * 60_000).toISOString(),
  createdAt: new Date().toISOString(),
};

async function open(page: Page, width: number) {
  await page.setViewportSize({ width, height: 900 });
  await page.route('**/api/v1/dashboard/stream*', (route: Route) =>
    route.abort(),
  );
  const staleSince = new Date(Date.now() - 10 * 60_000).toISOString();
  await page.route('**/api/v1/dashboard', (route: Route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        ...fullDashboard([
          pr(1),
          pr(2, {
            ci: 'failure',
            mergeStatus: 'conflicting',
            conflictConfirmed: true,
          }),
          pr(3, { queued: QUEUED }),
        ]),
        forges: [
          forgeHealth('github', {
            reachable: false,
            errorKind: 'unreachable',
            error: 'timeout',
            staleSince,
          }),
        ],
      }),
    }),
  );
  await page.goto('/pull-requests.html');
  await expect(page.locator('#pr-rows > .row')).toHaveCount(3);
}

async function expectCarriedChips(page: Page) {
  for (const number of [1, 2]) {
    const row = page.locator('#pr-rows > .row', {
      hasText: `Pull request ${number}`,
    });
    const chip = row.getByRole('group', {
      name: `Waiting for the forge, alrayyes/demo#${number}`,
    });
    await expect(chip).toBeVisible();
    await expect(chip.getByText('Earlier data', { exact: true })).toBeVisible();
    // The one chip: no marker beside it.
    await expect(row.getByText('Earlier data')).toHaveCount(1);
    await expect(chip).toHaveAccessibleDescription(WHY);
    await expect(row.locator('button.title')).toHaveAccessibleDescription(WHY);
  }
  const row = page.locator('#pr-rows > .row', { hasText: 'Pull request 3' });
  const queued = row.getByRole('group', {
    name: /^Queued · .+, alrayyes\/demo#3$/,
  });
  await expect(queued.getByText('Earlier data')).toBeVisible();
  await expect(queued.getByRole('button', { name: /^Cancel/ })).toBeVisible();
  await expect(row.getByText('Earlier data')).toHaveCount(1);
  await expect(row.locator('button.title')).toHaveAccessibleDescription(WHY);
  const overflow = await page.evaluate(
    () =>
      document.documentElement.scrollWidth -
      document.documentElement.clientWidth,
  );
  expect(overflow).toBeLessThanOrEqual(0);
  const results = await new AxeBuilder({ page })
    .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
    .analyze();
  expect(results.violations).toEqual([]);
}

for (const width of [390, 768, 1280]) {
  for (const scheme of ['light', 'dark'] as const) {
    test(`${scheme} at ${width}px: a carried-over row draws one chip, and axe is clean`, async ({
      page,
    }) => {
      await page.emulateMedia({ colorScheme: scheme });
      await open(page, width);
      await expectCarriedChips(page);
    });
  }

  test(`forced colours at ${width}px: the chip stays, and axe is clean`, async ({
    page,
  }) => {
    await page.emulateMedia({ forcedColors: 'active' });
    await open(page, width);
    await expectCarriedChips(page);
  });
}
