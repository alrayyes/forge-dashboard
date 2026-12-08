import AxeBuilder from '@axe-core/playwright';
import { expect, type Locator, type Page, type Route } from '@playwright/test';
import { serveChecks } from './checks-feed-helper';
import { mainBranchPageOf } from './nav-counts-helper';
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

async function open(
  page: Page,
  prs: object[] = PRS,
  path = '/pull-requests.html',
  rows = '#pr-rows > .row',
) {
  // The pill folds from the live jobs once a dialog watches them, so only the
  // touch test, which opens the dialog, serves any.
  await page.route('**/api/v1/dashboard/stream*', (route) => route.abort());
  await page.route('**/api/v1/dashboard*', (route: Route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify(fullDashboard(prs as never[])),
    }),
  );
  await page.goto(path);
  await expect(page.locator(rows)).toHaveCount(prs.length);
}

const row = (page: Page, title: string) =>
  page.locator('#pr-rows > .row', { hasText: `zz ${title}` });
const pill = (page: Page, title: string) =>
  row(page, title).locator('button.ci-pill');
const tip = (page: Page) => page.locator('.ci-tip');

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

async function expectNoSideScroll(page: Page) {
  expect(
    await page.evaluate(
      () =>
        document.documentElement.scrollWidth <=
        document.documentElement.clientWidth,
    ),
  ).toBe(true);
}

test.describe('CI pill popover', () => {
  // What only the assembled page proves: in a real list on a phone the popover
  // is whole, and neither the neighbouring rows nor the bottom bar cover or
  // clip it. Its text, hover, focus, Escape and placement are component tests
  // (ci-pill.component.ts).
  test('on a 375px phone the popover is whole on the screen, uncovered, and axe finds nothing', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 375, height: 700 });
    await open(page);

    await pill(page, 'Failing').hover();

    await expect(tip(page)).toHaveCount(1);
    await expectWhole(page, tip(page).locator('.ci-tip-box'));
    await expectOnTop(page);
    await expectNoSideScroll(page);
    await scan(page);
  });
});

// The list's card has rounded corners, and clipping to them must not cut off
// a popover that hangs past the last row.
const LISTS = [
  { name: 'Pull requests', path: '/pull-requests.html', kind: 'regular' },
  { name: 'Bots', path: '/bots.html', kind: 'dependency' },
  { name: 'Releases', path: '/releases.html', kind: 'release' },
];

test.describe('CI pill popover past the end of the list', () => {
  test.use({ viewport: { width: 1280, height: 900 } });

  for (const list of LISTS) {
    for (const rows of [1, 3]) {
      test(`${list.name}, ${rows} row(s): the last popover is whole on hover and keyboard focus, light and dark`, async ({
        page,
      }) => {
        const prs = Array.from({ length: rows }, (_, i) => ({
          ...pr(i + 1, `zz Row ${i + 1}`, 'failure', PRS[0].checks),
          kind: list.kind,
        }));
        await open(page, prs, list.path);
        const last = page.locator('#pr-rows button.ci-pill').last();

        for (const colorScheme of ['light', 'dark'] as const) {
          await page.emulateMedia({ colorScheme });
          await last.hover();
          await expect(tip(page)).toHaveCount(1);
          await expectOnTop(page);
          await scan(page);
          await page.mouse.move(0, 0);
          await expect(tip(page)).toHaveCount(0);

          await last.focus();
          await page.keyboard.press('Shift+Tab');
          await page.keyboard.press('Tab');
          await expect(last).toBeFocused();
          await expect(tip(page)).toHaveCount(1);
          await expectOnTop(page);
          await expectNoSideScroll(page);
          await last.blur();
        }
      });
    }
  }
});

test.describe('CI pill popover on a list that ends in a stack', () => {
  test.use({ viewport: { width: 1280, height: 900 } });

  test("the popover is whole and the stack's last row keeps the card's corners", async ({
    page,
  }) => {
    const prs = [1, 2].map((n) => ({
      ...pr(n, `zz Stacked ${n}`, 'failure', PRS[0].checks),
      stack: {
        position: n,
        size: 2,
        id: 'github:alrayyes/app#1',
        members: [1, 2],
        state: 'failure',
      },
      stackedOn: n === 2 ? { number: 1, url: PRS[0].url } : null,
      stackChildren: n === 1 ? [2] : [],
    }));
    await open(page, prs, '/pull-requests.html', '#pr-rows .row');
    const last = page.locator(
      '#pr-rows > .stack-group:last-child > .stack-member:last-child > .row',
    );

    await last.locator('button.ci-pill').hover();

    await expect(tip(page)).toHaveCount(1);
    await expectOnTop(page);
    await expect(last).not.toHaveCSS('border-bottom-left-radius', '0px');
    await expect(last).not.toHaveCSS('border-bottom-right-radius', '0px');
    await expectNoSideScroll(page);
  });
});

test.describe('CI pill popover on Main branches', () => {
  test.use({ viewport: { width: 1280, height: 900 } });

  test('one branch: the popover is whole under its card', async ({ page }) => {
    const branches = mainBranchPageOf(['failed']);
    branches.branches[0].checks = {
      passed: 10,
      skipped: 2,
      running: 3,
      waiting: 28,
      failed: 3,
      unknown: 0,
    } as (typeof branches.branches)[0]['checks'];
    await page.route('**/api/v1/dashboard/stream*', (route) => route.abort());
    await page.route('**/api/v1/dashboard*', (route: Route) =>
      route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify(fullDashboard([])),
      }),
    );
    await page.route('**/api/v1/main-branches', (route: Route) =>
      route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify(branches),
      }),
    );
    await page.goto('/');

    await page.locator('.mb-row button.ci-pill').hover();

    await expect(tip(page)).toHaveCount(1);
    await expectOnTop(page);
    await expectNoSideScroll(page);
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
