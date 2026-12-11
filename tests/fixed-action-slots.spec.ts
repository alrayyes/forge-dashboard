import AxeBuilder from '@axe-core/playwright';
import { expect, type Page, type Route } from '@playwright/test';
import { type Fixture, outputFor } from './allowed-actions-stand-in';
import allowedActions from './generated/allowed-actions.json';
import { fullDashboard } from './server-fields-helper';
import { test } from './server-fixture';

// Fixed action slots (#5886): the row's buttons sit in two slots, a secondary
// on the left and the primary on the right, so the action column lines up down
// the list. At 1280px the primary has the same x and width on every row; on a
// phone it ends at the card's right edge on every row, is not a full-width
// slab, and shares one line with the switch or the outlined button beside it.
// Only a browser sees this: the slots come from the cascade, the grid track
// and the real fonts, so no component test mounts what is measured. The DOM
// order half (the solid button last) is pinned by merge-button.component.ts.
// https://github.com/alrayyes/forge-dashboard/issues/5886

const SCHEMES = ['light', 'dark'] as const;
const TOLERANCE = 1;
// How far a primary's left edge may differ between rows. The slot is 93px and
// the widest label button is 95px, and text widths differ by a fraction of a
// pixel between machines, so edges were measured up to 4.3px apart. A real
// regression, such as a slab or a shifted slot, moves it by 10px or more.
const EDGE_TOLERANCE = 6;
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

// The row as the server sends it: what it offers and says come from the table
// the Go tests generate from the real rules, not from this spec.
function served(raw: ReturnType<typeof pr>) {
  const {
    allowedActions: actions,
    status,
    kind,
    outOfDate,
  } = outputFor(allowedActions as Fixture, raw);
  return { ...raw, allowedActions: actions, status, kind, outOfDate };
}

const ROWS = [
  pr(1, { title: 'Ready' }),
  pr(2, {
    title: 'Behind, update required',
    mergeStatus: 'blocked',
    behind: true,
  }),
  pr(3, { title: 'Behind, not required', behind: true }),
  pr(4, { title: 'Running', ci: 'pending' }),
  pr(6, {
    title: 'Armed, behind',
    behind: true,
    autoMergeEnabled: true,
    mergeStatus: 'blocked',
  }),
];

async function open(page: Page, path: string, rows: unknown[]) {
  await page.route('**/api/v1/pull-requests/merge', (route: Route) =>
    route.fulfill({
      status: 409,
      contentType: 'application/json',
      body: JSON.stringify({
        error: 'not mergeable',
        code: 'not_mergeable',
        message: 'No longer mergeable. Refresh to see the current state.',
      }),
    }),
  );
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
  await page.goto(path);
  await expect(page.locator('#pr-rows > .row')).toHaveCount(rows.length);
}

type Box = {
  left: number;
  right: number;
  width: number;
  top: number;
  bottom: number;
};

// The bar's controls, left to right, as boxes relative to the page.
async function controls(page: Page, index: number): Promise<Box[]> {
  return page.evaluate((i) => {
    const row = document.querySelectorAll('#pr-rows > .row')[i];
    return [
      ...row.querySelectorAll<HTMLElement>(
        '.row-action-bar button, .row-action-bar [role="switch"]',
      ),
    ].map((el) => {
      const b = el.getBoundingClientRect();
      return {
        left: b.left,
        right: b.right,
        width: b.width,
        top: b.top,
        bottom: b.bottom,
      };
    });
  }, index);
}

for (const width of [1280, 390] as const) {
  test(`the primary stands in the right-hand slot at ${width}px`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height: 900 });
    await open(page, '/pull-requests.html', ROWS.map(served));
    const all = [];
    for (let i = 0; i < ROWS.length; i++) all.push(await controls(page, i));
    const primaries = all.map((boxes) => boxes.at(-1) as Box);
    for (const p of primaries) {
      expect(Math.abs(p.right - primaries[0].right)).toBeLessThanOrEqual(
        TOLERANCE,
      );
      // The slot is 93px, the switch's width. The widest label, Update branch,
      // is 95px, so a slot's left edge may differ a little (EDGE_TOLERANCE).
      if (width === 1280)
        expect(Math.abs(p.left - primaries[0].left)).toBeLessThanOrEqual(
          EDGE_TOLERANCE,
        );
      // Never a slab across the card.
      expect(p.width).toBeLessThan(220);
    }
    for (const boxes of all) {
      // Everything else sits to the primary's left, on the same line.
      const primary = boxes.at(-1) as Box;
      for (const other of boxes.slice(0, -1)) {
        expect(other.right).toBeLessThanOrEqual(primary.left + TOLERANCE);
        expect(Math.abs(other.top - primary.top)).toBeLessThan(
          primary.bottom - primary.top,
        );
      }
    }
  });
}

// The order is what the CSS right-aligns, so pin it by name: a row that
// offers Merge with Update branch beside it ends on Merge, not on the other
// button, in the markup and on screen.
for (const width of [1280, 390] as const) {
  test(`Merge is the last control beside Update branch at ${width}px`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height: 900 });
    await open(page, '/pull-requests.html', ROWS.map(served));
    // Row 3 is mergeable and behind: Merge with Update branch beside it.
    const bar = page
      .locator('#pr-rows > .row')
      .nth(2)
      .locator('.row-action-bar');
    const names = await bar
      .locator('button, [role="switch"]')
      .evaluateAll((els) =>
        els.map(
          (e) => (e.textContent ?? '').trim() || e.getAttribute('aria-label'),
        ),
      );
    expect(names.at(-1)).toMatch(/^Merge$/);
    expect(names.some((n) => /^Update branch$/.test(n ?? ''))).toBe(true);
    const merge = await bar
      .getByRole('button', { name: 'Merge', exact: true })
      .boundingBox();
    const update = await bar
      .getByRole('button', { name: 'Update branch', exact: true })
      .boundingBox();
    expect(merge && update && update.x + update.width <= merge.x + 1).toBe(
      true,
    );
  });
}

// The bot's rebase is built apart from the bar and inserted into it, so its
// place is its own thing to pin: it lands before Merge, never after it.
for (const width of [1280, 390] as const) {
  test(`a bot's rebase sits before Merge at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 });
    await open(page, '/bots.html', [
      served(
        pr(9, {
          title: 'Bump a dependency',
          author: 'dependabot[bot]',
          behind: true,
        }),
      ),
    ]);
    const bar = page
      .locator('#pr-rows > .row')
      .first()
      .locator('.row-action-bar');
    const names = await bar
      .locator('button, [role="switch"]')
      .evaluateAll((els) =>
        els.map(
          (e) => (e.textContent ?? '').trim() || e.getAttribute('aria-label'),
        ),
      );
    expect(names.at(-1)).toBe('Merge');
    expect(names.some((n) => /Rebase/.test(n ?? ''))).toBe(true);
  });
}

for (const scheme of SCHEMES) {
  test(`axe is clean with fixed slots, ${scheme} at 390px and 1280px`, async ({
    page,
  }) => {
    await page.emulateMedia({ colorScheme: scheme });
    for (const width of [390, 1280]) {
      await page.setViewportSize({ width, height: 900 });
      await open(page, '/pull-requests.html', ROWS.map(served));
      const results = await new AxeBuilder({ page }).analyze();
      expect(results.violations).toEqual([]);
    }
  });
}
