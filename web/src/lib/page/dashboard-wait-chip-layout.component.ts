import { afterEach } from 'vitest';
import { installFakeStream as installStream } from '../../../../tests/fake-stream-helper';
import {
  dropPageColumn,
  pageColumn,
  quietStreamWatch,
  waitChipSnapshot as snapshot,
} from '../data/wait-chip-snapshot-fixture';
import {
  AxeBuilder,
  expect,
  type Locator,
  onHarness,
  type Page,
  type Route,
  test,
} from './pipeline-run-output-harness';

// #4596: on a desktop the waiting chip is a compact status, not a banner. It
// is as wide as its words and its button, 30px tall, and sits on the status
// pill's line where it fits. A row that has one is no taller than a row that
// has none by more than the chip's own line, and the title keeps (or gains)
// its width. The phone card keeps its 59px slot (#4590, #4593), which the chip
// shares with Cancel (#4971). Moved from tests/wait-chip-desktop.spec.ts
// (#5931).

const installFakeStream = onHarness(installStream);

test.beforeEach(async ({ page }) => {
  await quietStreamWatch(page);
  await installFakeStream(page);
  await page.addInitScript(() => {
    localStorage.setItem('related-band-open', 'true');
  });
});

afterEach(dropPageColumn);

type MockPR = Record<string, unknown>;

// What the list drew before this change, measured on the same pull request
// at each window width: the title cell's width, and the row's height with and
// without the chip (the slot reserved 44px, so the two were about equal on a
// narrow list and 43px apart on a wide one).
const BEFORE_TITLE = { 1000: 344, 1280: 204, 1600: 424 } as const;
// How much wider the title is now at each width: the wide row's repo track is
// 16px narrower. The narrow list's tracks hold the stacked status cell, so
// its title does not change.
const TITLE_GAIN = { 1000: 0, 1280: 16, 1600: 16 } as const;
const WIDTHS = [1000, 1280, 1600] as const;
// #7406: a list where a switch has a button beside it, here the second switch,
// gives the switches their own 192px column in place of the 8.5rem one. The
// one-line list only.
const SWITCH_COLUMN = { 1000: 0, 1280: 192 - 136, 1600: 192 - 136 } as const;
const CHIP_HEIGHT = 36;
const ROW_GAP = 6;

const makePR = (overrides: MockPR = {}): MockPR => ({
  forge: 'github',
  repo: 'alrayyes/forge-dashboard',
  number: 42,
  title: 'feat(api): add a retry budget to the webhook delivery queue',
  url: 'https://example.com/42',
  author: 'claude',
  draft: false,
  ci: 'success',
  labels: [],
  createdAt: new Date().toISOString(),
  updatedAt: new Date().toISOString(),
  mergeStatus: 'mergeable',
  behind: false,
  allowedActions: [{ action: 'merge' }, { action: 'close' }],
  autoUpdate: { enabled: false, source: 'repo', unavailable: null },
  ...overrides,
});

const armed = (code = 'checks_pending', overrides: MockPR = {}) =>
  makePR({
    ci: 'pending',
    mergeStatus: 'blocked',
    autoMergeEnabled: true,
    autoMerge: {
      state: 'waiting',
      code,
      message: 'Auto-merge is waiting for checks to finish.',
    },
    allowedActions: [
      { action: 'merge' },
      { action: 'close' },
      { action: 'cancel_auto_merge' },
    ],
    ...overrides,
  });

// A plain armed wait draws no chip: the pressed toggle and the CI pill say it
// (#5886). These specs pin the chip's layout, so they use the armed states
// that keep one: a merge under way. A stopped auto-merge is the merge-state chip (#6482).
const merging = (overrides: MockPR = {}) =>
  armed('', { autoMergeManager: 'forge', ...overrides });

const queuedItem = () => ({
  id: 'q1',
  action: 'update_branch',
  forge: 'github',
  fullName: 'alrayyes/forge-dashboard',
  number: 42,
  status: 'queued',
  runAt: new Date(Date.now() + 8 * 60_000).toISOString(),
  createdAt: new Date().toISOString(),
});

async function open(page: Page, width: number, pr: MockPR, extra: MockPR = {}) {
  await page.setViewportSize({ width, height: 900 });
  await page.unroute('**/api/v1/dashboard*').catch(() => {});
  await page.route('**/api/v1/dashboard*', (route: Route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify(snapshot(pr, extra)),
    }),
  );
  dropPageColumn();
  await page.goto('/pull-requests.html');
  pageColumn();
  await expect(page.locator('#pr-rows > .row')).toHaveCount(1);
}

const row = (page: Page) => page.locator('#pr-rows > .row').first();

async function box(locator: Locator) {
  const b = await locator.boundingBox();
  if (!b) throw new Error('no box');
  return b;
}

async function measure(page: Page) {
  return {
    height: (await box(row(page))).height,
    title: (await box(row(page).locator('.title-cell'))).width,
  };
}

for (const width of WIDTHS) {
  test.describe(`at ${width}px`, () => {
    test('an armed row is at most one chip line taller than a chipless one, and the title keeps its width', async ({
      page,
    }) => {
      // Comments and a button fill both columns, so the row keeps the list's
      // tracks, as the armed one does (#5126).
      await open(
        page,
        width,
        makePR({
          reviewComments: 2,
          unresolvedThreads: 1,
          allowedActions: [
            { action: 'merge', primary: true },
            { action: 'close' },
          ],
        }),
      );
      const plain = await measure(page);
      await open(page, width, merging());
      await expect(row(page).locator('.wait-chip')).toBeVisible();
      const withChip = await measure(page);
      expect(withChip.height).toBeLessThanOrEqual(
        plain.height + CHIP_HEIGHT + ROW_GAP,
      );
      expect(withChip.title).toBe(plain.title - SWITCH_COLUMN[width]);
      expect(withChip.title).toBeGreaterThanOrEqual(
        BEFORE_TITLE[width] + TITLE_GAIN[width],
      );
    });

    test('the chip is as wide as its content and one line tall', async ({
      page,
    }) => {
      await open(page, width, merging());
      const chip = row(page).locator('.wait-chip');
      await expect(chip).toBeVisible();
      const cell = await box(row(page).locator('.status-cell'));
      const c = await box(chip);
      expect(c.height).toBeLessThanOrEqual(CHIP_HEIGHT);
      // Capped by a narrow cell (the detail gives way), content-sized in a
      // wide one.
      expect(c.width).toBeLessThanOrEqual(cell.width);
      if (width >= 1280) expect(c.width).toBeLessThan(cell.width - 40);
      // The chip's own parts are on one line.
      const label = await box(chip.locator('.wait-chip-label'));
      expect(
        Math.abs(label.y + label.height / 2 - (c.y + c.height / 2)),
      ).toBeLessThan(8);
    });
  });
}

for (const width of [1280, 1600] as const) {
  test(`at ${width}px the chip sits on the status pill's line`, async ({
    page,
  }) => {
    await open(page, width, merging());
    const chip = await box(row(page).locator('.wait-chip'));
    const pill = await box(row(page).locator('.ci-pill'));
    expect(
      Math.abs(chip.y + chip.height / 2 - (pill.y + pill.height / 2)),
    ).toBeLessThan(8);
  });
}

test.describe('the other chip states', () => {
  const states: [string, () => MockPR, MockPR, string][] = [
    ['merging', () => merging(), {}, 'Merging'],
    [
      'queued',
      () =>
        makePR({ behind: true, mergeStatus: 'blocked', queued: queuedItem() }),
      { queuedActions: [queuedItem()] },
      'Queued',
    ],
  ];

  for (const [name, pr, extra, label] of states) {
    test(`${name} keeps its icon and words, in a 30px chip with a 28px button`, async ({
      page,
    }) => {
      await open(page, 1280, pr(), extra);
      const chip = row(page).locator('.wait-chip');
      await expect(chip.locator('.wait-chip-label')).toContainText(label);
      await expect(chip.locator('svg').first()).toBeVisible();
      const b = await box(chip);
      expect(b.height).toBe(30);
      const button = chip.getByRole('button');
      if (button.all().length > 0) {
        // The button sits inside the chip's 1px border, so 28px keeps the
        // chip at 30px.
        expect((await box(button)).height).toBe(28);
      }
    });
  }

  for (const width of [1280, 1600]) {
    for (const [name, pr, extra] of states) {
      test(`${name} shows its whole detail at ${width}px, in a chip narrower than the cell`, async ({
        page,
      }) => {
        await open(page, width, pr(), extra);
        const chip = row(page).locator('.wait-chip');
        await expect(chip).toBeVisible();
        const detail = chip.locator('.wait-chip-detail');
        if (detail.all().length > 0) {
          const fits = await detail.evaluate(
            (el) => el.scrollWidth <= el.clientWidth,
          );
          expect(fits, 'the detail is not cut by an ellipsis').toBe(true);
        }
        const cell = await box(row(page).locator('.status-cell'));
        expect((await box(chip)).width).toBeLessThan(cell.width - 40);
      });
    }
  }

  test('has no axe violations in light, dark and forced colors', async ({
    page,
  }) => {
    await open(page, 1280, merging());
    await expect(row(page).locator('.wait-chip')).toBeVisible();
    for (const media of [
      { colorScheme: 'light' },
      { colorScheme: 'dark' },
      { forcedColors: 'active' },
    ] as const) {
      await page.emulateMedia(media);
      const results = await new AxeBuilder({ page })
        .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
        .analyze();
      expect(results.violations, JSON.stringify(media)).toEqual([]);
    }
  });
});

test('an empty slot takes no room on a narrow list either', async ({
  page,
}) => {
  await open(page, 1000, makePR());
  const slot = await row(page).locator('.wait-slot').boundingBox();
  expect(slot === null || slot.height === 0).toBe(true);
});

const switchOf = (page: Page, name: string) =>
  row(page).getByRole('switch', { name, exact: true });

// #9264: the two switches stay together on the chip's line, on a phone card
// and in the stacked status cell alike.
// A real row waiting on checks draws their counts too, and an armed one says
// under the switches why Auto-update is on.
const COUNTS = {
  checks: { passed: 4, running: 2, waiting: 0, failed: 0 },
};
const BY_AUTO_MERGE = {
  autoUpdate: { enabled: true, source: 'autoMerge', unavailable: null },
};

for (const [width, counts] of [390, 768, 1000].flatMap(
  (w) =>
    [
      [w, {}],
      [w, COUNTS],
      [w, BY_AUTO_MERGE],
    ] as const,
)) {
  const words = Object.keys(counts)[0] ?? 'nothing else';
  test(`at ${width}px both switches share the chip's line, with ${words}`, async ({
    page,
  }) => {
    await open(page, width, merging(counts));
    const chip = await box(row(page).locator('.wait-chip'));
    const autoMerge = await box(switchOf(page, 'Auto-merge'));
    const autoUpdate = await box(switchOf(page, 'Auto-update'));
    const cell = await box(row(page).locator('.status-cell'));
    expect(
      await page.evaluate(
        () =>
          document.documentElement.scrollWidth -
          document.documentElement.clientWidth,
      ),
    ).toBe(0);
    const middle = chip.y + chip.height / 2;
    // In a stacked cell the 44px target reaches 5px up and 9px down (#4945),
    // so its middle is 2px under the chip's.
    for (const control of [autoMerge, autoUpdate]) {
      expect(
        Math.abs(control.y + control.height / 2 - middle),
      ).toBeLessThanOrEqual(width > 760 ? 2 : 1);
    }
    expect(
      Math.abs(autoMerge.x - (chip.x + chip.width) - ROW_GAP),
    ).toBeLessThanOrEqual(1);
    expect(
      Math.abs(autoUpdate.x - (autoMerge.x + autoMerge.width)),
    ).toBeLessThanOrEqual(1);
    expect(
      Math.abs(autoUpdate.x + autoUpdate.width - (cell.x + cell.width)),
    ).toBeLessThanOrEqual(1);
  });
}

test('on a 320px phone the switches take the next line together', async ({
  page,
}) => {
  await open(page, 320, merging());
  const chip = await box(row(page).locator('.wait-chip'));
  const autoMerge = await box(switchOf(page, 'Auto-merge'));
  const autoUpdate = await box(switchOf(page, 'Auto-update'));
  expect(autoMerge.y).toBeGreaterThanOrEqual(chip.y + chip.height);
  expect(autoUpdate.y).toBe(autoMerge.y);
});

// Large text makes the pair wider than the card, so the switches wrap inside it.
for (const width of [320, 390]) {
  test(`at ${width}px with a 32px root font both switches stay inside the card`, async ({
    page,
  }) => {
    await open(page, width, merging());
    await page.addStyleTag({ content: 'html { font-size: 32px; }' });
    await expect(row(page).locator('.wait-chip')).toBeVisible();
    const card = await box(row(page));
    for (const name of ['Auto-merge', 'Auto-update']) {
      const control = await box(switchOf(page, name));
      expect(control.x, name).toBeGreaterThanOrEqual(card.x - 0.5);
      expect(control.x + control.width, name).toBeLessThanOrEqual(
        card.x + card.width + 0.5,
      );
    }
  });
}

// The chip is no longer as wide as the card (#4593): the switches share its
// 59px line on a phone (#4971).
test('the phone card has a 59px chip from the edge of the status cell', async ({
  page,
}) => {
  await open(page, 390, merging());
  const chip = await box(row(page).locator('.wait-chip'));
  const cell = await box(row(page).locator('.status-cell'));
  expect(chip.height).toBe(59);
  expect(Math.abs(chip.x - cell.x)).toBeLessThanOrEqual(1);
});

// The detail gives way (an ellipsis, with the tooltip) only when the cell is
// too narrow for it. Whatever the width or root font size, the page does not
// scroll sideways and the chip stays inside its row and passes axe.
for (const width of [761, 1000, 1190, 1191, 1280, 1600]) {
  for (const rootPx of [16, 32]) {
    test(`an armed row does not overflow at ${width}px with a ${rootPx}px root font`, async ({
      page,
    }) => {
      await open(page, width, merging());
      await page.addStyleTag({ content: `html { font-size: ${rootPx}px; }` });
      const chip = row(page).locator('.wait-chip');
      await expect(chip).toBeVisible();
      const rowBox = await box(row(page));
      const c = await box(chip);
      expect(c.x + c.width).toBeLessThanOrEqual(rowBox.x + rowBox.width + 0.5);
      expect(
        await page.evaluate(
          () =>
            document.documentElement.scrollWidth <=
            document.documentElement.clientWidth,
        ),
      ).toBe(true);
      const results = await new AxeBuilder({ page })
        .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
        .analyze();
      expect(results.violations).toEqual([]);
    });
  }
}

// #4909: the chip's inner spacing. The hourglass, the label and the button
// sit the same distance apart, and the chip's right edge is as far from its
// last part as its left edge is from the icon, in every state, with and
// without the button.
async function gaps(page: Page) {
  const chip = row(page).locator('.wait-chip');
  const c = await box(chip);
  const icon = await box(chip.locator('.wait-chip-icon'));
  const text = await box(chip.locator('.wait-chip-text'));
  const button = chip.getByRole('button');
  const hasButton = button.all().length > 0;
  const b = hasButton ? await box(button) : null;
  const last = b ?? text;
  return {
    left: icon.x - c.x - 1,
    right: c.x + c.width - 1 - (last.x + last.width),
    iconToText: text.x - (icon.x + icon.width),
    textToButton: b ? b.x - (text.x + text.width) : null,
    chipRight: c.x + c.width,
  };
}

const spacingStates: [string, () => MockPR, MockPR, string][] = [
  ['waiting with a button', () => merging(), {}, 'waiting'],
  ['settled with a button', () => merging(), {}, 'settled'],
  ['stalled with a button', () => merging(), {}, 'stalled'],
  [
    'waiting without a button',
    () =>
      makePR({ behind: true, mergeStatus: 'blocked', queued: queuedItem() }),
    { queuedActions: [queuedItem()] },
    'waiting',
  ],
  [
    'settled without a button',
    () =>
      makePR({ behind: true, mergeStatus: 'blocked', queued: queuedItem() }),
    { queuedActions: [queuedItem()] },
    'settled',
  ],
];

for (const width of [1280, 390]) {
  test.describe(`chip spacing at ${width}px`, () => {
    for (const [name, pr, extra, state] of spacingStates) {
      test(`${name} is evenly spaced`, async ({ page }) => {
        await open(page, width, pr(), extra);
        const chip = row(page).locator('.wait-chip');
        await expect(chip).toBeVisible();
        await chip.evaluate((el, s) => el.setAttribute('data-state', s), state);
        if (name.endsWith('without a button')) {
          await chip.getByRole('button').evaluate((el) => el.remove());
        }
        const g = await gaps(page);
        const rowBox = await box(row(page));
        expect(g.chipRight).toBeLessThanOrEqual(rowBox.x + rowBox.width + 0.5);
        expect(Math.abs(g.right - g.left), 'right equals left').toBeLessThan(
          0.5,
        );
        expect(
          Math.abs(g.iconToText - g.left),
          'icon to label equals the edge gap',
        ).toBeLessThan(0.5);
        if (g.textToButton !== null) {
          expect(
            Math.abs(g.textToButton - g.iconToText),
            'label to button equals icon to label',
          ).toBeLessThan(0.5);
        }
        expect(
          await page.evaluate(
            () =>
              document.documentElement.scrollWidth <=
              document.documentElement.clientWidth,
          ),
        ).toBe(true);
        const results = await new AxeBuilder({ page })
          .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
          .analyze();
        expect(results.violations).toEqual([]);
      });
    }
  });
}
