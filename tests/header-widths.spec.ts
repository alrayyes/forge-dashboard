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

async function open(page: Page, width: number) {
  const branches = mainBranchPageFor(112, 13);
  const body = JSON.stringify(
    dashboardBody({
      generatedAt: new Date().toISOString(),
      forges: [forgeHealth('github')],
      pullRequests: [],
      issues: [],
      openIssueCount: 309,
      firstRefreshDone: true,
      ...countFields({
        pullRequests: part(127, 15),
        issues: { total: 309 },
        releases: part(22, 3),
        bots: part(114, 11),
      }),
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
  // The counts are in whichever navigation this width shows.
  await expect(
    page.locator('.nav-total').filter({ hasText: '309', visible: true }),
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
    const signOut = await box(page, '#logout-button');
    expect(brand.x + brand.width).toBeLessThanOrEqual(nav.x);
    // One row of navigation: no taller than one of its 30 to 44px items.
    expect(nav.height).toBeLessThanOrEqual(44);
    const centre = (b: typeof nav) => b.y + b.height / 2;
    expect(Math.abs(centre(brand) - centre(nav))).toBeLessThan(2);
    expect(Math.abs(centre(signOut) - centre(nav))).toBeLessThan(2);
    // The name is out of sight, and still the home link's name.
    expect((await box(page, '.brand-name')).width).toBeLessThanOrEqual(1);
    await expect(page.locator('header .brand')).toHaveAccessibleName(
      /Forge Board/,
    );
    expect(brand.width).toBeGreaterThanOrEqual(44);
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

for (const width of [768, 820]) {
  test(`at ${width}px with 200% text the header does not scroll sideways`, async ({
    page,
  }) => {
    await open(page, width);
    await page.addStyleTag({ content: 'html { font-size: 200% }' });

    const nav = await box(page, '.app-nav');
    const signOut = await box(page, '#logout-button');
    expect(nav.x + nav.width).toBeLessThanOrEqual(width);
    expect(signOut.x + signOut.width).toBeLessThanOrEqual(width);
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
