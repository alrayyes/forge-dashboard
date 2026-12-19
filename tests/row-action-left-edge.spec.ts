import AxeBuilder from '@axe-core/playwright';
import { expect, type Page, type Route } from '@playwright/test';
import { type Fixture, outputFor } from './allowed-actions-stand-in';
import allowedActions from './generated/allowed-actions.json';
import { fullDashboard } from './server-fields-helper';
import { test } from './server-fixture';

// The row's primary control starts at the same x on every row at the
// widths between a phone and the one-line row (#5629). The owner's screenshot
// was 1190px, where the list is narrower than the one-line row and the status
// cell stacks: each button then started where its own label ended, so Merge,
// Update branch and the rebase began at four different x values. The fixed
// slots (#5886) fixed that at 1280px and fixed-action-slots.spec.ts pins it
// there; this spec holds the stacked widths. The 44px press target is a phone
// rule (hit-areas.spec.ts), so no size is checked here.
// https://github.com/alrayyes/forge-dashboard/issues/5629

// The widest label button, Update branch, is 95px in a 93px slot, and text
// widths differ by a fraction of a pixel between machines, so edges were
// measured up to 4.3px apart (fixed-action-slots.spec.ts). The broken layout
// moved them by 40px or more.
const EDGE_TOLERANCE = 6;
const RIGHT_TOLERANCE = 1;

function pr(number: number, over: Record<string, unknown> = {}) {
  return {
    forge: 'github',
    repo: 'alrayyes/app',
    number,
    title: `Pull request ${number}`,
    url: `https://example.com/pull/${number}`,
    author: 'claude',
    draft: false,
    ci: 'success',
    labels: [],
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
    mergeStatus: 'mergeable',
    behind: false,
    ...over,
  };
}

function served(raw: ReturnType<typeof pr>) {
  const {
    allowedActions: actions,
    status,
    kind,
    outOfDate,
  } = outputFor(allowedActions as Fixture, raw);
  return { ...raw, allowedActions: actions, status, kind, outOfDate };
}

// Merge alone, Merge beside Update branch, Update branch alone: the three
// widths of label that started at different x in the screenshot.
const ROWS = [
  pr(1, { title: 'Ready' }),
  pr(2, {
    title: 'Behind, update required',
    mergeStatus: 'blocked',
    behind: true,
  }),
  pr(3, { title: 'Behind, not required', behind: true }),
  pr(5, { title: 'Ready again' }),
];

async function open(page: Page, rows: unknown[]) {
  await page.route('**/api/v1/dashboard/stream*', (route: Route) =>
    route.abort(),
  );
  await page.route('**/api/v1/dashboard*', (route: Route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify(
        fullDashboard(rows as Parameters<typeof fullDashboard>[0]),
      ),
    }),
  );
  await page.goto('/pull-requests.html');
  await expect(page.locator('#pr-rows > .row')).toHaveCount(rows.length);
}

// The bar's last control is the primary: a button, or the split button that
// holds Merge and its chevron, which is the slot.
async function primaries(page: Page) {
  return page.evaluate(() =>
    [...document.querySelectorAll('#pr-rows > .row')].map((row) => {
      const bar = row.querySelector('.row-action-bar');
      const all = [
        ...(bar?.querySelectorAll<HTMLElement>(
          ':scope > :not([role="switch"])',
        ) ?? []),
      ];
      const el = all.at(-1);
      if (!el) return null;
      const b = el.getBoundingClientRect();
      return {
        name: el.textContent?.trim() ?? '',
        left: b.left,
        right: b.right,
        count: all.length,
      };
    }),
  );
}

for (const width of [1190, 1024, 820, 768] as const) {
  test(`the primary has the same left and right edge on every row at ${width}px`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height: 900 });
    await open(page, ROWS.map(served));
    const found = (await primaries(page)).filter((p) => p !== null);
    // Update branch left the bar for the Behind chip (#7280): the two behind
    // rows draw it there, and Merge stands alone in the bar on every row.
    await expect(
      page.locator('#pr-rows > .row .behind-widget').getByRole('button', {
        name: 'Update branch',
        exact: true,
      }),
    ).toHaveCount(2);
    expect(found.length).toBeGreaterThan(1);
    const lone = found.filter((p) => p.count === 1);
    expect(lone.length).toBeGreaterThan(1);
    // Every row ends at one right edge, with or without a button beside it.
    for (const p of found)
      expect(Math.abs(p.right - found[0].right), p.name).toBeLessThanOrEqual(
        RIGHT_TOLERANCE,
      );
    // A lone control, Merge or Update branch, starts at one left edge too. Two
    // controls share the cell's width, so the left edge of a pair is not held.
    for (const p of lone)
      expect(Math.abs(p.left - lone[0].left), p.name).toBeLessThanOrEqual(
        EDGE_TOLERANCE,
      );
  });
}

test('axe is clean on the stacked rows at 1190px', async ({ page }) => {
  await page.setViewportSize({ width: 1190, height: 900 });
  await open(page, ROWS.map(served));
  const results = await new AxeBuilder({ page }).analyze();
  expect(results.violations).toEqual([]);
});
