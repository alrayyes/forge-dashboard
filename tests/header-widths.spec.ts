import AxeBuilder from '@axe-core/playwright';
import { expect, type Page } from '@playwright/test';
import { dashboardBody } from './dashboard-body-helper';
import { forgeHealth } from './forge-health-helper';
import {
  branchFields,
  countFields,
  draftFields,
  mainBranchPageFor,
} from './nav-counts-helper';
import { test } from './server-fixture';

// The header with two and three digit counts: the brand mark shares a row with
// the navigation from the phone breakpoint to 900px (#6125), and nothing
// scrolls sideways (#6169). CSS on the assembled header, so it needs the page.
// https://github.com/alrayyes/forge-dashboard/issues/6125

const part = (total: number, failed: number) => ({
  total,
  failed,
  running: 0,
  passed: total - failed,
  cancelled: 0,
  noChecks: 0,
  awaitingApproval: 0,
  behindBase: 0,
  inConflict: 0,
});

async function open(
  page: Page,
  width: number,
  needsYou = { total: 0, urgent: 0, unread: [] as string[] },
) {
  const branches = mainBranchPageFor(112, 13);
  const counts = countFields(
    {
      pullRequests: part(127, 15),
      issues: { total: 309 },
      releases: part(22, 3),
      bots: part(114, 11),
    },
    0,
    48,
  );
  const body = JSON.stringify(
    dashboardBody({
      generatedAt: new Date().toISOString(),
      forges: [forgeHealth('github')],
      pullRequests: [],
      issues: [],
      openIssueCount: 309,
      firstRefreshDone: true,
      ...counts,
      countsByKind: { ...counts.countsByKind, needsYou },
      ...branchFields({
        ...branches,
        branches: branches.branches.map((b) => ({
          ...b,
          checks: { ...b.checks, unknown: 0 },
        })),
      }),
      repos: [],
      hiddenDrafts: 0,
      ...draftFields({ pullRequests: 0, releases: 0, bots: 0 }),
      autoMerged: [],
      queuedActions: [],
      readIntervalSeconds: 30,
      recentlyStarted: false,
      hideDependencyDashboard: false,
      ignoredTitlesSet: false,
    }),
  );
  await page.route('**/api/v1/dashboard/stream*', (r) => r.abort());
  await page.route('**/api/v1/dashboard*', (r) =>
    r.fulfill({ contentType: 'application/json', body }),
  );
  await page.setViewportSize({ width, height: 900 });
  await page.goto('/settings.html');
  // The counts are in whichever navigation this width shows. The phone bar has
  // Releases (22) in the slot Issues (309) has in the header (#7380).
  const total = width <= 760 ? /^22$/ : /^309$/;
  await expect(
    page.locator('.nav-total').filter({ hasText: total, visible: true }),
  ).toHaveCount(1);
}

const sideways = (page: Page) =>
  page.evaluate(() => document.documentElement.scrollWidth - innerWidth);

async function box(page: Page, selector: string) {
  const found = await page.locator(selector).boundingBox();
  if (!found) throw new Error(`${selector} is not shown`);
  return found;
}

for (const width of [768, 820, 900]) {
  test(`at ${width}px the mark and the navigation share one row`, async ({
    page,
  }) => {
    await open(page, width);

    const brand = await box(page, 'header .brand');
    const nav = await box(page, '.app-nav');
    const account = await box(page, '#account-button');
    expect(brand.x + brand.width).toBeLessThanOrEqual(nav.x);
    // One row of navigation: no taller than one of its 30 to 44px items.
    expect(nav.height).toBeLessThanOrEqual(44);
    const centre = (b: typeof nav) => b.y + b.height / 2;
    expect(Math.abs(centre(brand) - centre(nav))).toBeLessThan(2);
    expect(Math.abs(centre(account) - centre(nav))).toBeLessThan(2);
    // The name is out of sight, and still the home link's name.
    expect((await box(page, '.brand-name')).width).toBeLessThanOrEqual(1);
    await expect(page.locator('header .brand')).toHaveAccessibleName(
      /Forge Board/,
    );
    expect(brand.width).toBeGreaterThanOrEqual(44);
    expect(await sideways(page)).toBeLessThanOrEqual(0);
  });
}

// The Milestones icon is in the header at every width from 761px, with the
// navigation still on one row beside the mark (#8259). A phone has it in the
// More sheet.
// The bell takes room beside the avatar (#8875): at zero it is a bare icon.
for (const width of [
  761, 768, 820, 900, 1024, 1139, 1180, 1209, 1210, 1280, 1439, 1440,
]) {
  test(`at ${width}px the Milestones icon is shown and the navigation is one row`, async ({
    page,
  }) => {
    await open(page, width);

    await expect(page.locator('.app-nav .milestones-link')).toBeVisible();
    // It counts the open milestones, like its neighbours (#8441).
    await expect(
      page.locator('.app-nav .milestones-link .nav-total'),
    ).toHaveText('48');
    await expect(
      page.locator('.app-nav .milestones-link'),
    ).toHaveAccessibleName('48, Milestones, 48 total');
    const brand = await box(page, 'header .brand');
    const nav = await box(page, '.app-nav');
    expect(brand.x + brand.width).toBeLessThanOrEqual(nav.x);
    expect(nav.height).toBeLessThanOrEqual(44);
    expect(await sideways(page)).toBeLessThanOrEqual(0);
  });
}

// The widest the bell gets must not push the menu to a second row (#8875).
for (const width of [761, 1024, 1139, 1180, 1209, 1210, 1280]) {
  test(`at ${width}px a bell reading 99+ leaves the navigation on one row`, async ({
    page,
  }) => {
    await open(page, width, { total: 120, urgent: 120, unread: [] });

    await expect(page.locator('.needs-you-link .nav-total')).toHaveText('99+');
    const brand = await box(page, 'header .brand');
    const nav = await box(page, '.app-nav');
    expect(brand.x + brand.width).toBeLessThanOrEqual(nav.x);
    expect(nav.height).toBeLessThanOrEqual(44);
    expect(await sideways(page)).toBeLessThanOrEqual(0);
  });
}

// Up to 760px the tab bar carries the navigation (#6170), so the header holds
// only the mark.
for (const width of [421, 430, 600, 760]) {
  test(`at ${width}px the tab bar replaces the header navigation, with no sideways scroll`, async ({
    page,
  }) => {
    await open(page, width);

    await expect(page.locator('.app-nav')).toBeHidden();
    await expect(page.locator('.bottom-nav')).toBeVisible();
    expect(await sideways(page)).toBeLessThanOrEqual(0);
  });
}

for (const width of [320, 390]) {
  test(`at ${width}px the phone header keeps the name and does not scroll sideways`, async ({
    page,
  }) => {
    await open(page, width);

    expect((await box(page, '.brand-name')).width).toBeGreaterThan(50);
    await expect(page.locator('.app-nav')).toBeHidden();
    expect(await sideways(page)).toBeLessThanOrEqual(0);
  });
}

test('above the range the name shows', async ({ page }) => {
  await open(page, 1280);

  expect((await box(page, '.brand-name')).width).toBeGreaterThan(50);
});

for (const width of [761, 768, 820, 1280]) {
  test(`at ${width}px with 200% text the header does not scroll sideways`, async ({
    page,
  }) => {
    await open(page, width);
    await page.addStyleTag({ content: 'html { font-size: 200% }' });

    const nav = await box(page, '.app-nav');
    const account = await box(page, '#account-button');
    expect(nav.x + nav.width).toBeLessThanOrEqual(width);
    expect(account.x + account.width).toBeLessThanOrEqual(width);
    expect(await sideways(page)).toBeLessThanOrEqual(0);
  });
}

test('at 421px with 200% text the tab bar stays inside the width', async ({
  page,
}) => {
  await open(page, 421);
  await page.addStyleTag({ content: 'html { font-size: 200% }' });

  const bar = await box(page, '.bottom-nav');
  expect(bar.x + bar.width).toBeLessThanOrEqual(421);
  expect(await sideways(page)).toBeLessThanOrEqual(0);
});

for (const scheme of ['light', 'dark'] as const) {
  test(`the compact header has no axe violations, ${scheme}`, async ({
    page,
  }) => {
    await page.emulateMedia({ colorScheme: scheme });
    await open(page, 820);

    const results = await new AxeBuilder({ page })
      .include('header')
      .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
      .analyze();
    expect(results.violations).toEqual([]);
  });
}

// Larger numbers and icons from 1024px, so they read at a glance (#6134). The
// sizes are CSS on the assembled header, and change at a viewport width.
// https://github.com/alrayyes/forge-dashboard/issues/6134
const sizes = (page: Page) =>
  page.evaluate(() => {
    const all = (selector: string) => [...document.querySelectorAll(selector)];
    const size = (e: Element) => {
      const { width, height } = e.getBoundingClientRect();
      return { width: Math.round(width), height: Math.round(height) };
    };
    const unique = <T>(values: T[]) =>
      [...new Set(values.map((v) => JSON.stringify(v)))].map(
        (v) => JSON.parse(v) as T,
      );

    return {
      linkHeights: unique(
        all('.app-nav .theme-toggle, #account-button').map(
          (e) => size(e).height,
        ),
      ),
      account: unique(all('#account-button').map(size)),
      icons: unique(
        all('.app-nav .theme-toggle > svg')
          .filter((e) => e.getBoundingClientRect().width > 0)
          .map(size),
      ),
      pillHeights: unique(
        all('.app-nav .nav-pills').map((e) => size(e).height),
      ),
      numbers: unique(
        all('.app-nav .nav-pills').map((e) => getComputedStyle(e).fontSize),
      ),
      glyphs: unique(
        // The still clock stands in for the spinner only under reduced motion,
        // and the spinner's box grows as it turns.
        all('.app-nav .nav-pills svg:not(.glyph-clock, .glyph-spin)').map(size),
      ),
    };
  });

for (const width of [1024, 1280]) {
  test(`at ${width}px the navigation is drawn larger`, async ({ page }) => {
    await open(page, width);

    expect(await sizes(page)).toEqual({
      // A button with its name is taller than the avatar: counted ones by
      // their pills, Insights by its icon.
      linkHeights: [expect.any(Number), 40, 36],
      account: [{ width: 36, height: 36 }],
      icons: [{ width: 18, height: 18 }],
      pillHeights: [24],
      numbers: ['13px'],
      glyphs: [{ width: 13, height: 13 }],
    });
    const brand = await box(page, 'header .brand');
    const nav = await box(page, '.app-nav');
    const account = await box(page, '#account-button');
    // Still one row with the brand, three digit counts and all.
    const centre = (b: typeof nav) => b.y + b.height / 2;
    expect(Math.abs(centre(brand) - centre(nav))).toBeLessThan(2);
    expect(Math.abs(centre(account) - centre(nav))).toBeLessThan(2);
    expect(nav.x + nav.width).toBeLessThanOrEqual(width);
    expect(account.x + account.width).toBeLessThanOrEqual(width);
    expect(await sideways(page)).toBeLessThanOrEqual(0);
  });
}

for (const width of [820, 1023]) {
  test(`at ${width}px the navigation keeps its size`, async ({ page }) => {
    await open(page, width);

    expect(await sizes(page)).toEqual({
      linkHeights: [40, 30],
      account: [{ width: 30, height: 30 }],
      icons: [{ width: 16, height: 16 }],
      pillHeights: [20],
      numbers: ['11px'],
      glyphs: [{ width: 11, height: 11 }],
    });
  });
}

test('at 1024px with 200% text the larger header does not scroll sideways', async ({
  page,
}) => {
  await open(page, 1024);
  await page.addStyleTag({ content: 'html { font-size: 200% }' });

  const nav = await box(page, '.app-nav');
  expect(nav.x + nav.width).toBeLessThanOrEqual(1024);
  expect(await sideways(page)).toBeLessThanOrEqual(0);
});

for (const scheme of ['light', 'dark'] as const) {
  test(`the larger header has no axe violations, ${scheme}`, async ({
    page,
  }) => {
    await page.emulateMedia({ colorScheme: scheme });
    await open(page, 1280);

    const results = await new AxeBuilder({ page })
      .include('header')
      .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
      .analyze();
    expect(results.violations).toEqual([]);
  });
}

// Each button in the menu says what it opens, at every width that has the menu
// (#5869, #8491).
// https://github.com/alrayyes/forge-dashboard/issues/8491
const LABELS = [
  'Branches',
  'Pull requests',
  'Releases',
  'Bots',
  'Issues',
  'Milestones',
  'Insights',
];

for (const width of [761, 768, 820, 1023, 1024, 1280, 1440]) {
  test(`at ${width}px every button in the menu shows its name`, async ({
    page,
  }) => {
    await open(page, width);

    await expect(
      page.locator('.app-nav .nav-label').filter({ visible: true }),
    ).toHaveText(LABELS);
    await expect(page.locator('.app-nav a')).toHaveCount(LABELS.length);
    // Below 1024px a counted button has no room for its icon.
    await expect(
      page
        .locator('.app-nav a:has(.nav-pills) > svg')
        .filter({ visible: true }),
    ).toHaveCount(width < 1024 ? 0 : 6);
    await expect(
      page.locator('.app-nav a[href="/insights.html"] > svg'),
    ).toBeVisible();
    const nav = await box(page, '.app-nav');
    expect(nav.height).toBeLessThanOrEqual(44);
    expect(await sideways(page)).toBeLessThanOrEqual(0);
  });
}

for (const scheme of ['light', 'dark'] as const) {
  for (const width of [768, 820, 1024, 1280]) {
    test(`the labelled header at ${width}px has no axe violations, ${scheme}`, async ({
      page,
    }) => {
      await page.emulateMedia({ colorScheme: scheme });
      await open(page, width);
      await page.locator('#account-button').click();
      // Settings is the open page.
      await expect(
        page.locator('.account-panel [aria-current="page"]'),
      ).toHaveText('Settings');

      const results = await new AxeBuilder({ page })
        .include('header')
        .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
        .analyze();
      expect(results.violations).toEqual([]);
    });
  }
}

// Forced colours drop the row's tint and recolour the ring, so both need a
// mark that does not rest on the accent colour (#8491).
test('the current page shows in the account menu under forced colours', async ({
  page,
}) => {
  await page.emulateMedia({ forcedColors: 'active' });
  await open(page, 1280);
  await page.locator('#account-button').click();

  await expect(page.locator('#account-button')).toHaveCSS(
    'border-top-width',
    '2px',
  );
  await expect(page.locator('.account-row[aria-current="page"]')).toHaveCSS(
    'outline-style',
    'solid',
  );
  await expect(page.locator('.account-row[href="/help"]')).toHaveCSS(
    'outline-style',
    'none',
  );
});
