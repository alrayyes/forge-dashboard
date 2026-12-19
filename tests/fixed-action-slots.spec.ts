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
  pr(8, { title: 'Pending, behind', ci: 'pending', behind: true }),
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
  isSwitch: boolean;
};

// The bar's controls, left to right, as boxes relative to the page.
// Reads the boxes once two reads in a row agree, so a row still laying out
// (a control arriving, the bar reflowing) is never measured mid-move.
async function controls(page: Page, index: number): Promise<Box[]> {
  let last = '';
  await expect
    .poll(async () => {
      const boxes = await readControls(page, index);
      const now = JSON.stringify(boxes);
      // A row whose only action is Update branch has no bar controls since
      // the Behind chip took it (#7280), so two equal reads settle it.
      const settled = now === last;
      last = now;
      return settled;
    })
    .toBe(true);
  return readControls(page, index);
}

async function readControls(page: Page, index: number): Promise<Box[]> {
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
        isSwitch: el.getAttribute('role') === 'switch',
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
    // A row whose only control is the switch has no primary: the switch has
    // its own column (#7406).
    const primaries = all
      .filter((boxes) => boxes.length > 0 && !boxes.at(-1)?.isSwitch)
      .map((boxes) => boxes.at(-1) as Box);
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
    for (const boxes of all.filter((b) => b.length > 0)) {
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
    // Update branch is the Behind chip's now (#7280), not a bar control.
    expect(names.some((n) => /^Update branch$/.test(n ?? ''))).toBe(false);
    const merge = await bar
      .getByRole('button', { name: 'Merge', exact: true })
      .boundingBox();
    const update = await page
      .locator('#pr-rows > .row')
      .nth(2)
      .locator('.behind-widget')
      .getByRole('button', { name: 'Update branch', exact: true })
      .boundingBox();
    expect(
      merge &&
        update &&
        (update.x + update.width <= merge.x + 1 ||
          update.y + update.height <= merge.y + 1),
    ).toBe(true);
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

// The Auto-merge switch has its own fixed column before the button column
// (#7406), so it is at the same x on a row with no button, one, or several.
// Our own design call: the sources for fixed action columns cover buttons, not
// state controls. The button column's floor is 8.5rem, the widest row's width.
// https://github.com/alrayyes/forge-dashboard/issues/7406
async function switchesAndRows(page: Page) {
  return page.evaluate(() =>
    [...document.querySelectorAll<HTMLElement>('#pr-rows > .row')].map(
      (row) => {
        const bar = row.querySelector('.row-action-bar');
        const sw = bar?.querySelector<HTMLElement>('[role="switch"]');
        const b = sw?.getBoundingClientRect();
        const buttons = bar
          ? [...bar.querySelectorAll('button:not([role="switch"])')].length
          : 0;
        return {
          title: row.querySelector('.title-text')?.textContent?.trim() ?? '',
          left: b?.left ?? null,
          // How far the switch is from the bar's right edge: the button
          // column's 93px and the 4px gap sit between them.
          fromEdge:
            b && bar ? bar.getBoundingClientRect().right - b.right : null,
          buttons,
          height: row.getBoundingClientRect().height,
        };
      },
    ),
  );
}

// Beside Update branch or Merge the switch has the same x as alone, to the
// sub-pixel: the slot is 93px whatever the font, and the 97px it sat from the
// edge when alone and the 193px of a row with a button moved by 100px before.
const SWITCH_TOLERANCE = 1;
// The 93px primary slot and the 4px gap.
const BUTTON_COLUMN = 97;

test('the Auto-merge switch has the same x with none and one button at 1280px', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  await open(page, '/pull-requests.html', ROWS.map(served));
  const rows = (await switchesAndRows(page)).filter((r) => r.left !== null);
  // Update branch left the bar for the Behind chip (#7280), so no switch row
  // has a button beside it here; the bot case below holds the other shape.
  expect(rows.length).toBeGreaterThan(1);
  expect(new Set(rows.map((r) => r.buttons))).toEqual(new Set([0]));
  for (const r of rows)
    expect(
      Math.abs((r.left as number) - (rows[0].left as number)),
      `${r.title} (${r.buttons} buttons)`,
    ).toBeLessThanOrEqual(SWITCH_TOLERANCE);
  for (const r of rows)
    expect(r.fromEdge, r.title).toBeGreaterThanOrEqual(BUTTON_COLUMN - 1);
});

// A bot's row offers the split rebase button and a Merge beside the switch, so
// the bar wraps: the switch is on the first line, the buttons under it.
test('the Auto-merge switch has the same x with none and several buttons at 1280px', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  const bot = { author: 'dependabot[bot]' };
  await open(page, '/bots.html', [
    served(pr(21, { ...bot, title: 'Bot running', ci: 'pending' })),
    served(
      pr(22, {
        ...bot,
        title: 'Bot running, behind',
        ci: 'pending',
        behind: true,
      }),
    ),
  ]);
  const rows = await switchesAndRows(page);
  expect(rows.map((r) => r.buttons > 1)).toEqual([false, true]);
  expect(
    Math.abs((rows[1].left as number) - (rows[0].left as number)),
  ).toBeLessThanOrEqual(SWITCH_TOLERANCE);
  // Not at the right edge: that is the button column's.
  for (const r of rows)
    expect(r.fromEdge, r.title).toBeGreaterThanOrEqual(BUTTON_COLUMN - 1);
});

// A running row has two switches since #5886: Auto-update fills the button
// slot at the right edge and Auto-merge sits one button column from it, the
// x it has beside Merge or Update branch. A list with only Merge buttons keeps
// the 132px floor, so a running row arriving in it widens the action track
// to the two-column floor once (132px to 188px, the same as a list with an
// armed Update branch row), and every row then shares it. The track is one
// CSS rule per list, so the running row leaving it, or turning ready, puts
// back the 132px of the Ready-only list; the first assertion is that list.
async function actionTrack(page: Page) {
  const tracks = await page
    .locator('#pr-rows')
    .evaluate((el) => getComputedStyle(el).gridTemplateColumns);
  // The action track is the one before the 22px arrow.
  return tracks.split(' ').at(-2);
}

test('Auto-update takes the button slot and Auto-merge sits beside it at 1280px', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  // The fixture row is a running one: it has the two switches.
  expect(ROWS[3].title).toBe('Running');
  expect(ROWS[3].ci).toBe('pending');
  await open(page, '/pull-requests.html', [served(ROWS[0])]);
  expect(await actionTrack(page)).toBe('132px');
  await open(page, '/pull-requests.html', [served(ROWS[0]), served(ROWS[3])]);
  const running = (await switchesAndRows(page)).find((r) => r.left !== null);
  expect(running?.fromEdge as number).toBeGreaterThanOrEqual(BUTTON_COLUMN - 1);
  expect(running?.buttons).toBe(0);
  expect(await actionTrack(page)).toBe('188px');
  // An armed, behind row has no Update branch in the bar since #7280, so it
  // keeps the floor.
  await open(page, '/pull-requests.html', [served(ROWS[5])]);
  expect(await actionTrack(page)).toBe('132px');
  // Back to Ready only: the floor comes back.
  await open(page, '/pull-requests.html', [served(ROWS[0])]);
  expect(await actionTrack(page)).toBe('132px');
});

// A Bots page row that is running has the same two switches, at the same x as
// a pull request's, and no button of its own to push Auto-merge from its place.
test('a running bot row has Auto-merge and Auto-update at the same x as any row at 1280px', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  await open(page, '/pull-requests.html', [served(ROWS[3])]);
  const plain = (await controls(page, 0)).map((b) => b.left);
  await open(page, '/bots.html', [
    served(pr(21, { author: 'dependabot[bot]', title: 'Bot', ci: 'pending' })),
  ]);
  const bot = await controls(page, 0);
  expect(bot.map((b) => b.isSwitch)).toEqual([true, true]);
  for (const [i, b] of bot.entries())
    expect(Math.abs(b.left - plain[i])).toBeLessThanOrEqual(EDGE_TOLERANCE);
});

for (const width of [768, 390] as const) {
  test(`a row with no button does not overflow or grow at ${width}px`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height: 900 });
    await open(page, '/pull-requests.html', ROWS.map(served));
    const overflow = await page.evaluate(
      () =>
        document.documentElement.scrollWidth -
        document.documentElement.clientWidth,
    );
    expect(overflow).toBeLessThanOrEqual(0);
    const rows = await switchesAndRows(page);
    // Rows with the Behind chip are taller by its Update button (#7280).
    const none = rows.filter(
      (r) => r.left !== null && r.buttons === 0 && !/behind/i.test(r.title),
    );
    expect(none.length).toBeGreaterThan(0);
    // A row with no button is no taller than one with a button.
    const tallest = Math.max(
      ...rows.filter((r) => r.buttons > 0).map((r) => r.height),
    );
    for (const r of none) expect(r.height).toBeLessThanOrEqual(tallest + 1);
  });
}

// Two-slot rule (#5886): Auto-update is drawn only where nothing follows it.
// A bot's armed, behind row whose allowed actions hold a rebase but not Update
// branch draws Cancel and the rebase, no Auto-update, and the switch is where
// it is beside Update branch.
for (const author of ['renovate[bot]', 'dependabot[bot]']) {
  test(`an armed behind ${author} row with a rebase and no Update branch has no Auto-update at 1280px`, async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1280, height: 900 });
    const raw = pr(51, {
      author,
      title: 'Bot armed behind',
      ci: 'pending',
      behind: true,
      autoMergeEnabled: true,
      mergeStatus: 'blocked',
    });
    const row = served(raw);
    const actions = row.allowedActions as { action: string }[];
    // The fixture must offer a rebase, or the case proves nothing.
    expect(actions.some((a) => /rebase/.test(a.action))).toBe(true);
    const withoutUpdate = {
      ...row,
      allowedActions: actions.filter((a) => a.action !== 'update_branch'),
    };
    await open(page, '/bots.html', [withoutUpdate]);
    const bar = page.locator('#pr-rows > .row').first();
    await expect(bar.getByRole('switch', { name: 'Auto-merge' })).toBeVisible();
    await expect(bar.getByRole('switch', { name: 'Auto-update' })).toHaveCount(
      0,
    );
    // The slots come from container-query tracks that settle after the first
    // paint, and a CI box was read once with the rebase wrapped under the
    // switch (gap -122.9, #7755). Wait for the row to settle: the boxes stop
    // moving between two animation frames and the controls are on one line.
    // A layout that never settles still fails, with the last boxes shown.
    await expect
      .poll(
        async () => {
          const first = await controls(page, 0);
          await page.evaluate(
            () =>
              new Promise<void>((done) =>
                requestAnimationFrame(() =>
                  requestAnimationFrame(() => done()),
                ),
              ),
          );
          const again = await controls(page, 0);
          return JSON.stringify(first) === JSON.stringify(again) &&
            again.length === 2
            ? again[1].top === again[0].top
            : false;
        },
        { message: 'the bar settles on one line' },
      )
      .toBe(true);
    const boxes = await controls(page, 0);
    // One switch, then the rebase in the primary slot, 4px apart on one
    // line: Auto-merge sits beside it as it does beside any button.
    expect(boxes.map((b) => b.isSwitch)).toEqual([true, false]);
    expect(boxes[1].left - boxes[0].right).toBeCloseTo(4, 0);
    expect(boxes[1].top).toBe(boxes[0].top);
  });
}
