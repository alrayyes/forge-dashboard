import AxeBuilder from '@axe-core/playwright';
import { expect, type Locator, type Page, type Route } from '@playwright/test';
import { dashboardBody } from './dashboard-body-helper';
import { forgeHealth } from './forge-health-helper';
import fixture from './generated/behind-status.json';
import { test } from './server-fixture';
import { dismissToasts } from './toast-helper';

// An armed row that is behind offers Update branch as an ordinary button
// beside the pressed Auto-merge toggle (#6360, #6370). It used to be
// the "Auto-merge on" chip's label (#4942), which on a touch screen only said
// the toggle's state a second time. The row stays as tall as a plain one
// (#4784) and the title keeps its floor (#4795).

const base = fixture.pullRequests.notStrict as Record<string, unknown>;

const LABELS = [
  { name: 'bug', color: 'd73a4a' },
  { name: 'Refs #4784', color: 'ededed' },
];

const PLAIN = {
  ...base,
  labels: LABELS,
  number: 1,
  title: 'Plain',
  ci: 'success',
  autoMergeEnabled: false,
  autoMerge: null,
  behind: false,
  allowedActions: [{ action: 'merge', primary: true }, { action: 'close' }],
};

// Behind, armed, and the checks still running.
const ARMED = {
  ...base,
  labels: LABELS,
  number: 2,
  title: 'Armed and behind',
  ci: 'running',
  checks: { ...(base.checks as object), passed: 23, running: 3 },
  autoMerge: {
    state: 'waiting',
    code: 'checks_pending',
    message: 'Auto-merge is waiting for the checks to finish.',
  },
};

async function open(
  page: Page,
  width: number,
  armed: Record<string, unknown> = ARMED,
) {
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
          pullRequests: [PLAIN, armed],
          issues: [],
          openIssueCount: 0,
          repos: [],
          hiddenDrafts: 0,
        }),
      ),
    }),
  );
  await page.goto('/pull-requests.html');
  await expect(page.locator('#pr-rows > .row')).toHaveCount(2);
}

// Behind and armed, but Update branch is listed blocked, so it is locked.
const LOCKED = {
  ...ARMED,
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

function rowOf(page: Page) {
  return page.locator('#pr-rows > .row').nth(1);
}

const updateOf = (row: Locator) =>
  row.getByRole('button', { name: 'Update branch', exact: true });

const toggleOf = (row: Locator) =>
  row.getByRole('button', { name: 'Auto-merge', exact: true, pressed: true });

for (const width of [1100, 1280, 1503, 1700, 1970]) {
  test.describe(`armed row with Update branch at ${width}px (#6360)`, () => {
    test('has the button and the toggle, no chip, and is as tall as a plain row', async ({
      page,
    }, info) => {
      await open(page, width);
      const armed = rowOf(page);
      await expect(updateOf(armed)).toBeVisible();
      await expect(toggleOf(armed)).toBeVisible();
      await expect(armed.locator('.wait-chip')).toHaveCount(0);
      await expect(armed).not.toContainText('Auto-merge on');
      // The button says the row is behind, so no chip repeats it (#6339).
      await expect(armed).not.toContainText('Out of date');
      // Outlined, in the secondary slot left of the toggle (#5886).
      await expect(updateOf(armed)).toHaveClass(/row-action-secondary/);
      expect((await updateOf(armed).boundingBox())!.x).toBeLessThan(
        (await toggleOf(armed).boundingBox())!.x,
      );
      const m = await armed.evaluate((r) => ({
        row: r.getBoundingClientRect().height,
        title: r.querySelector('.title-cell')!.getBoundingClientRect().width,
      }));
      const plain = (await page
        .locator('#pr-rows > .row')
        .first()
        .boundingBox())!.height;
      info.annotations.push({
        type: 'measured',
        description: JSON.stringify({ width, plain, ...m }),
      });
      // The title keeps its floor (#4795), and the row is within a pixel of a
      // row with no wait at all.
      expect(m.title).toBeGreaterThanOrEqual(200);
      expect(Math.abs(m.row - plain)).toBeLessThanOrEqual(1);
    });
  });
}

test.describe('using Update branch on an armed row (#6360)', () => {
  test('Enter runs it, and the row hands over to the updating chip', async ({
    page,
  }) => {
    let updates = 0;
    let release: () => void = () => {};
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    await page.route('**/api/v1/pull-requests/update-branch', async (route) => {
      updates++;
      await gate;
      await route.fulfill({ status: 202 });
    });
    await open(page, 1280);
    const armed = rowOf(page);
    await updateOf(armed).focus();
    await page.keyboard.press('Enter');
    await expect(
      armed.getByRole('group', { name: /^Updating branch/ }),
    ).toBeVisible();
    await expect(updateOf(armed)).toHaveCount(0);
    release();
    await expect.poll(() => updates).toBe(1);
  });

  test('a locked Update branch keeps aria-disabled and gives its reason', async ({
    page,
  }) => {
    let updates = 0;
    await page.route('**/api/v1/pull-requests/update-branch', (route) => {
      updates++;
      return route.fulfill({ status: 202 });
    });
    await open(page, 1280, LOCKED);
    const update = rowOf(page).getByRole('button', { name: /^Update branch/ });
    await expect(update).toHaveAttribute('aria-disabled', 'true');
    await expect(update).toHaveAccessibleDescription(
      /Wait for the runs to start/,
    );
    await update.focus();
    await page.keyboard.press('Enter');
    expect(updates).toBe(0);
  });

  test('a refused update leaves its reason on the row', async ({ page }) => {
    // The reason stays on the row's failure line once the toast is gone (#918).
    await page.route('**/api/v1/pull-requests/update-branch', (route) =>
      route.fulfill({
        status: 409,
        contentType: 'application/json',
        body: JSON.stringify({
          error: 'conflict',
          code: 'conflict',
          message: "Can't update cleanly. Resolve the conflict on the forge.",
        }),
      }),
    );
    await open(page, 1280, ARMED);
    const armed = rowOf(page);
    await updateOf(armed).click();
    await expect(page.locator('body')).not.toBeFocused();
    await dismissToasts(page);
    const line = armed.locator('.row-feedback-line');
    await expect(line).toBeVisible();
    await expect(line).toContainText("Can't update cleanly");
  });
});

// Every armed, behind row with Update branch listed draws it, whatever the
// auto-merge waits for or says (#6370). The server marks it primary and names
// it in the status where a strict base holds Merge back.
const STRICT_PRIMARY = {
  allowedActions: [
    { action: 'merge', blocked: { code: 'behind', message: 'Behind' } },
    { action: 'close' },
    { action: 'update_branch', primary: true },
    { action: 'cancel_auto_merge' },
  ],
  mergeStatus: 'blocked',
  status: {
    code: 'behind',
    message: 'Behind the base branch',
    action: 'update_branch',
  },
};

const armedOn = (
  state: string,
  code: string,
  extra: Record<string, unknown> = {},
) => ({
  ...ARMED,
  ...extra,
  autoMerge: { state, code, message: 'Waiting.' },
});

const WAITS = [
  ['a strict base', armedOn('waiting', 'behind'), 0],
  [
    'a strict base with Update branch primary',
    armedOn('waiting', 'behind', STRICT_PRIMARY),
    0,
  ],
  ['a parent', armedOn('waiting', 'stacked'), 0],
  ['a review', armedOn('waiting', 'review_required'), 0],
  ['a rate limit', armedOn('waiting', 'rate_limited'), 0],
  ['a stopped auto-merge', armedOn('stopped', 'checks_failing'), 1],
  ['a merge under way', armedOn('waiting', ''), 1],
] as const;

for (const [name, pr, chips] of WAITS) {
  test(`an armed, behind row held by ${name} has Update branch (#6370)`, async ({
    page,
  }) => {
    await open(page, 1280, pr);
    const armed = rowOf(page);
    await expect(updateOf(armed)).toHaveCount(1);
    await expect(updateOf(armed)).toBeVisible();
    await expect(toggleOf(armed)).toBeVisible();
    // The toggle says it is on; only Stopped and Merging add a chip.
    await expect(armed.locator('.wait-chip')).toHaveCount(chips);
    await expect(armed).not.toContainText('Auto-merge on');
  });
}

test('an armed row that is not behind has no Update branch (#6370)', async ({
  page,
}) => {
  await open(page, 1280, armedOn('waiting', 'stacked', { behind: false }));
  await expect(toggleOf(rowOf(page))).toBeVisible();
  await expect(updateOf(rowOf(page))).toHaveCount(0);
});

for (const width of [390, 768, 1280]) {
  test(`strict, stopped and merging rows fit with no axe violations at ${width}px (#6370)`, async ({
    page,
  }) => {
    for (const [name, pr] of WAITS.filter(
      ([, , chips], i) => i === 1 || chips === 1,
    )) {
      await open(page, width, pr);
      const armed = rowOf(page);
      await expect(updateOf(armed), name).toBeVisible();
      await expect(toggleOf(armed), name).toBeVisible();
      expect(
        await page.evaluate(() => document.documentElement.scrollWidth),
        name,
      ).toBeLessThanOrEqual(width);
      // The title keeps its floor (#4795), or on a tablet what a plain row has.
      const titles = await page
        .locator('#pr-rows > .row .title-cell')
        .evaluateAll((all) => all.map((t) => t.getBoundingClientRect().width));
      expect(titles[1], name).toBeGreaterThanOrEqual(Math.min(200, titles[0]));
      // Nothing in the row's controls lies over another.
      const boxes = [];
      for (const part of [
        updateOf(armed),
        toggleOf(armed),
        armed.locator('.wait-chip'),
      ])
        if (await part.isVisible()) boxes.push((await part.boundingBox())!);
      for (const [i, a] of boxes.entries())
        for (const b of boxes.slice(i + 1))
          expect(
            a.x + a.width <= b.x + 1 ||
              b.x + b.width <= a.x + 1 ||
              a.y + a.height <= b.y + 1 ||
              b.y + b.height <= a.y + 1,
            name,
          ).toBe(true);
      const results = await new AxeBuilder({ page })
        .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
        .analyze();
      expect(results.violations, name).toEqual([]);
    }
  });
}

// A comments pill and labels leave the title the least room (#4795).
for (const width of [1000, 1280, 1503]) {
  test(`comments pill, labels and Update branch keep the title 200px at ${width}px`, async ({
    page,
  }) => {
    await open(page, width, {
      ...ARMED,
      reviewComments: 4,
      unresolvedThreads: 1,
    });
    const armed = rowOf(page);
    await expect(updateOf(armed)).toBeVisible();
    const title = (await armed.locator('.title-cell').boundingBox())!;
    expect(title.width).toBeGreaterThanOrEqual(200);
  });
}

test.describe('touch (#6360)', () => {
  test.use({ hasTouch: true });

  test('one tap runs Update branch, and both buttons are tall enough', async ({
    page,
  }) => {
    let updates = 0;
    await page.route('**/api/v1/pull-requests/update-branch', (route) => {
      updates++;
      return route.fulfill({ status: 202 });
    });
    await open(page, 390);
    const armed = rowOf(page);
    await expect(armed.locator('.wait-chip')).toHaveCount(0);
    for (const button of [updateOf(armed), toggleOf(armed)]) {
      expect((await button.boundingBox())!.height).toBeGreaterThanOrEqual(44);
    }
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth),
    ).toBeLessThanOrEqual(390);
    await updateOf(armed).tap();
    await expect.poll(() => updates).toBe(1);
  });
});

// One scan per distinct state and width: the idle row and the locked one.
for (const width of [390, 1280]) {
  test(`the armed, behind row has no axe violations at ${width}px (#6360)`, async ({
    page,
  }) => {
    for (const [state, pr] of [
      ['idle', ARMED],
      ['locked', LOCKED],
    ] as const) {
      await open(page, width, pr);
      await expect(
        rowOf(page).getByRole('button', { name: /^Update branch/ }),
      ).toBeVisible();
      const results = await new AxeBuilder({ page })
        .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
        .analyze();
      expect(results.violations, `${state} at ${width}px`).toEqual([]);
    }
  });
}
