import AxeBuilder from '@axe-core/playwright';
import { expect, type Locator, type Page, type Route } from '@playwright/test';
import { serveChecks } from './checks-feed-helper';
import { fullDashboard } from './server-fields-helper';
import { test } from './server-fixture';

// Pointing at a row's CI pill, or tabbing to it, shows what its checks did
// (#6059): a summary and a line per state. It only repeats the pill, so it is
// hidden from a screen reader, moves nothing, and a tap still opens the
// pipeline dialog.

const AXE_TAGS = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'];

function pr(number: number, title: string, ci: string, checks: object) {
  return {
    forge: 'github',
    repo: 'alrayyes/app',
    number,
    title,
    url: `https://example.test/alrayyes/app/pull/${number}`,
    author: 'ryankes',
    draft: false,
    ci,
    checks,
    labels: [],
    createdAt: new Date().toISOString(),
    updatedAt: new Date(Date.now() - number * 1000).toISOString(),
    mergeStatus: 'blocked',
    behind: false,
    kind: 'regular',
  };
}

const PRS = [
  pr(1, 'zz Failing', 'failure', {
    passed: 10,
    running: 3,
    waiting: 28,
    failed: 3,
  }),
  pr(2, 'zz Failed', 'failure', {
    passed: 43,
    running: 0,
    waiting: 0,
    failed: 1,
  }),
  pr(3, 'zz Passed', 'success', {
    passed: 44,
    running: 0,
    waiting: 0,
    failed: 0,
  }),
];

async function open(page: Page) {
  // The pill folds from the live jobs once a dialog watches them, so only the
  // touch test, which opens the dialog, serves any.
  await page.route('**/api/v1/dashboard/stream*', (route) => route.abort());
  await page.route('**/api/v1/dashboard*', (route: Route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify(fullDashboard(PRS as never[])),
    }),
  );
  await page.goto('/pull-requests.html');
  await expect(page.locator('#pr-rows > .row')).toHaveCount(PRS.length);
}

const row = (page: Page, title: string) =>
  page.locator('#pr-rows > .row', { hasText: `zz ${title}` });
const pill = (page: Page, title: string) =>
  row(page, title).locator('button.ci-pill');
const tip = (page: Page) => page.locator('.ci-tip');

// Everything that must not move when the popover opens: the row's own box, the
// pill's, and the next row's.
async function layout(page: Page) {
  return page.evaluate(() =>
    [...document.querySelectorAll('#pr-rows > .row, #pr-rows .ci-pill')].map(
      (el) => {
        const r = el.getBoundingClientRect();

        return [r.x, r.y, r.width, r.height].map(Math.round);
      },
    ),
  );
}

async function scan(page: Page) {
  const results = await new AxeBuilder({ page }).withTags(AXE_TAGS).analyze();
  expect(results.violations).toEqual([]);
}

async function expectWhole(page: Page, locator: Locator) {
  const box = await locator.boundingBox();
  const width = page.viewportSize()?.width ?? 0;
  if (!box) throw new Error('the popover has no box');
  expect(box.x).toBeGreaterThanOrEqual(0);
  expect(box.x + box.width).toBeLessThanOrEqual(width);
}

// Nothing paints over the popover or clips it: the element at each of its
// corners and its middle is the popover (a clipped or covered one is not).
async function expectOnTop(page: Page) {
  const covered = await page.evaluate(() => {
    const box = document.querySelector('.ci-tip-box');
    if (!box) return ['no popover'];
    const r = box.getBoundingClientRect();
    const points = [
      [r.left + 8, r.top + 8],
      [r.right - 8, r.top + 8],
      [r.left + 8, r.bottom - 8],
      [r.right - 8, r.bottom - 8],
      [r.left + r.width / 2, r.top + r.height / 2],
    ];

    return points
      .filter(([x, y]) => !box.contains(document.elementFromPoint(x, y)))
      .map(([x, y]) => {
        const e = document.elementFromPoint(x, y);
        return `${Math.round(x)},${Math.round(y)} ${e?.tagName}.${e?.className}`;
      });
  });
  expect(covered).toEqual([]);
}

test.describe('CI pill popover', () => {
  test('hovering shows the summary and a line per state, moves nothing, and has no axe violation', async ({
    page,
  }) => {
    await open(page);
    const before = await layout(page);

    await pill(page, 'Failing').hover();

    await expect(tip(page)).toHaveCount(1);
    await expect(tip(page).locator('.ci-tip-summary')).toHaveText(
      '13 of 44 checks done, 3 failed',
    );
    await expect(tip(page).locator('.ci-tip-row')).toHaveText([
      '3 checks failed',
      '3 checks running',
      '28 checks waiting',
      '10 checks passed',
    ]);
    expect(await layout(page)).toEqual(before);
    await expectOnTop(page);
    // The name says it once: the popover is hidden from a screen reader.
    await expect(tip(page)).toHaveAttribute('aria-hidden', 'true');
    await expect(pill(page, 'Failing')).toHaveAccessibleName(
      /^Failing 13 of 44 checks done, 3 failed Open pipeline$|^Failing 13 of 44 checks done, 3 failed$/,
    );
    await scan(page);
  });

  test('stays open under the pointer, closes when it leaves, and a finished failure counts what failed', async ({
    page,
  }) => {
    await open(page);

    await pill(page, 'Failed').hover();
    await expect(tip(page).locator('.ci-tip-summary')).toHaveText(
      '1 of 44 checks failed',
    );
    await expect(tip(page).locator('.ci-tip-row')).toHaveText([
      '1 check failed',
      '43 checks passed',
    ]);
    await tip(page).locator('.ci-tip-box').hover();
    await expect(tip(page)).toHaveCount(1);

    await page.mouse.move(2, 2);
    await expect(tip(page)).toHaveCount(0);
  });

  test('opens on keyboard focus, Escape closes it and keeps focus, and axe finds nothing', async ({
    page,
  }) => {
    await open(page);
    const before = await layout(page);

    await pill(page, 'Failing').focus();
    await page.keyboard.press('Shift+Tab');
    await page.keyboard.press('Tab');
    await expect(pill(page, 'Failing')).toBeFocused();
    await expect(tip(page)).toHaveCount(1);
    expect(await layout(page)).toEqual(before);
    await scan(page);

    await page.keyboard.press('Escape');

    await expect(tip(page)).toHaveCount(0);
    await expect(pill(page, 'Failing')).toBeFocused();
    await expect(page.locator('#pipeline-dialog')).not.toBeVisible();
  });

  test('a pill with nothing to add has no popover', async ({ page }) => {
    await open(page);

    await pill(page, 'Passed').hover();

    await expect(tip(page)).toHaveCount(0);
  });

  test('on a 375px phone the popover is whole on the screen and nothing shifts', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 375, height: 700 });
    await open(page);
    const before = await layout(page);

    await pill(page, 'Failing').hover();

    await expect(tip(page)).toHaveCount(1);
    await expectWhole(page, tip(page).locator('.ci-tip-box'));
    await expectOnTop(page);
    expect(await layout(page)).toEqual(before);
    expect(
      await page.evaluate(
        () =>
          document.documentElement.scrollWidth <=
          document.documentElement.clientWidth,
      ),
    ).toBe(true);
    await scan(page);
  });
});

test.describe('CI pill popover on touch', () => {
  test.use({ hasTouch: true, viewport: { width: 375, height: 700 } });

  test('a tap opens the pipeline dialog and shows no popover', async ({
    page,
  }) => {
    await serveChecks(page, () => []);
    await open(page);

    await pill(page, 'Failing').tap();

    await expect(page.locator('#pipeline-dialog')).toBeVisible();
    await expect(tip(page)).toHaveCount(0);
  });
});
