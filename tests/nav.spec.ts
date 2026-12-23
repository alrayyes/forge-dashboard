import AxeBuilder from '@axe-core/playwright';
import { expect, type Page } from '@playwright/test';
import { dashboardBody } from './dashboard-body-helper';
import { forgeHealth } from './forge-health-helper';
import {
  branchFields,
  countFields,
  mainBranchPageFor,
} from './nav-counts-helper';
import { test } from './server-fixture';

// Coverage for issue #269: one persistent nav, shared markup, present and
// consistent on every page rather than a per-page "back to X" link.
//
// Locators are scoped to `.app-nav` (the header's own nav landmark,
// aria-label="Main") rather than a bare `a[aria-label="..."]`, since
// #645's mobile bottom tab bar (`.bottom-nav`, aria-label="Mobile
// navigation") reuses the same per-destination labels on every `(app)`
// page — an unscoped locator would match two elements there and fail
// Playwright's strict mode. See openspec/changes/mobile-bottom-nav/
// design.md - Decisions.
// In menu order: Branches, Pull requests, Releases, Bots, Issues, then the
// rest (#1279, #1321).
// `tab` is what the bottom bar's accessible name contains, since its visible
// word for Pull requests is the shorter "PRs".
const NAV_PAGES = [
  { path: '/', label: 'Branches', tab: 'Branches' },
  { path: '/pull-requests.html', label: 'Pull requests', tab: 'PRs' },
  { path: '/releases.html', label: 'Releases', tab: 'Releases' },
  { path: '/bots.html', label: 'Bots', tab: 'Bots' },
  { path: '/issues.html', label: 'Issues', tab: 'Issues' },
  { path: '/milestones.html', label: 'Milestones', tab: 'Milestones' },
  { path: '/insights.html', label: 'Insights', tab: 'Insights' },
  { path: '/settings.html', label: 'Settings', tab: 'Settings' },
];

// Pull requests, Issues and Bots leave the navigation while their count is 0
// (#1228, #1415), and Releases stays once its count is known (#8066). Before
// any count is known, as on the pages with no session, only these three are
// there; the page you are on keeps its own link.
const ALWAYS_THERE = ['Branches', 'Milestones', 'Insights', 'Settings'];
const linksOn = (label: string) =>
  NAV_PAGES.filter((p) => ALWAYS_THERE.includes(p.label) || p.label === label);

// A nav link's name opens with the numbers drawn on it when it has counts
// (#1944), so links are found by where they go, never by how the name starts.
const navLink = (page: Page, path: string) =>
  page.locator(`.app-nav a[href="${path}"]`);
const pathOf = (label: string) => {
  const found = NAV_PAGES.find((p) => p.label === label);
  if (!found) throw new Error(`no nav page called ${label}`);
  return found.path;
};

const NO_SESSION_PAGES = ['/disclaimer.html', '/privacy.html'];

// With something on every page, so no link is left out (#1228): a regular
// pull request, a release, a bot's and an issue.
async function serveEveryPage(page: Page) {
  const pr = (number: number, kind: string) => ({
    forge: 'github',
    repo: 'alrayyes/forge-dashboard',
    number,
    title: `Pull request ${number}`,
    url: `https://example.com/${number}`,
    author: 'claude',
    draft: false,
    ci: 'success',
    labels: [],
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
    mergeStatus: 'mergeable',
    kind,
  });
  await page.route('**/api/v1/dashboard/stream*', (r) => r.abort());
  await page.route('**/api/v1/dashboard*', (route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify(
        dashboardBody({
          generatedAt: new Date().toISOString(),
          forges: [forgeHealth('github')],
          pullRequests: [
            pr(1, 'regular'),
            pr(2, 'release'),
            pr(3, 'dependency'),
          ],
          issues: [],
          openIssueCount: 1,
          // With counts, every name opens with its numbers (#1944), so the
          // checks below must not lean on the name starting with the page.
          ...countFields({
            pullRequests: { total: 15, failed: 2, passed: 10, running: 3 },
            issues: { total: 1 },
            releases: { total: 1, failed: 0, passed: 1 },
            bots: { total: 1, failed: 0, passed: 1 },
          }),
          ...branchFields(mainBranchPageFor(12, 3)),
        }),
      ),
    }),
  );
}

test.describe('persistent top nav', () => {
  // The Milestones icon waits for 1440px, where the header has room (#8259).
  test.use({ viewport: { width: 1440, height: 900 } });

  for (const { path, label } of NAV_PAGES) {
    test(`on ${path}, every nav icon is present and ${label} is marked current`, async ({
      page,
    }) => {
      await page.goto(path);

      for (const other of linksOn(label)) {
        await expect(navLink(page, other.path)).toBeVisible();
      }

      await expect(navLink(page, path)).toHaveAttribute('aria-current', 'page');
      for (const other of linksOn(label)) {
        if (other.label === label) continue;
        await expect(navLink(page, other.path)).not.toHaveAttribute(
          'aria-current',
          /.*/,
        );
      }
    });
  }

  // The order the user asked for (#1321): Branches, Pull requests, Releases,
  // Bots, then Issues, and the rest after them.
  const MENU_ORDER = [
    'Branches',
    'Pull requests',
    'Releases',
    'Bots',
    'Issues',
    'Milestones',
    'Insights',
    'Settings',
  ];

  test('the header menu runs Branches, Pull requests, Releases, Bots, Issues (#1321)', async ({
    page,
  }) => {
    await serveEveryPage(page);
    await page.goto('/settings.html');
    await expect(page.locator('.app-nav a[href="/issues.html"]')).toBeVisible();

    const hrefs = await page
      .locator('.app-nav a[aria-label]')
      .evaluateAll((els) => els.map((e) => e.getAttribute('href')));

    // The audit log sits between Insights and Settings; Help (#6852) is the
    // last icon, after Settings.
    const order = MENU_ORDER.map(pathOf);
    order.splice(order.indexOf('/settings.html'), 0, '/audit-log.html');
    expect(hrefs).toEqual([...order, '/help']);
  });

  test('the phone tab bar keeps that order, and More holds the rest (#1321, #6170)', async ({
    page,
  }) => {
    await serveEveryPage(page);
    await page.setViewportSize(MOBILE_VIEWPORT);
    await page.goto('/settings.html');
    await expect(
      page.locator('.bottom-nav a[href="/releases.html"]'),
    ).toBeVisible();

    const hrefs = await page
      .locator('.bottom-nav-link')
      .evaluateAll((els) => els.map((e) => e.getAttribute('href')));

    // The last stop is the More button, which has no href.
    expect(hrefs).toEqual([
      '/',
      '/pull-requests.html',
      '/bots.html',
      '/releases.html',
      null,
    ]);

    await page.getByRole('button', { name: /^More/ }).click();
    const sheet = await page
      .locator('dialog.more-sheet a')
      .evaluateAll((els) => els.map((e) => e.getAttribute('href')));
    expect(sheet).toEqual([
      '/issues.html',
      '/milestones.html',
      '/insights.html',
      '/audit-log.html',
      '/help',
      '/settings.html',
    ]);
  });

  // The Webhooks page is gone (#4029). Its menu item goes with it, and a saved
  // link lands on the per-repo controls in Settings.
  test('no Webhooks item in the header menu or the phone tab bar (#4029)', async ({
    page,
  }) => {
    await page.goto('/settings.html');
    await expect(
      page.locator('.app-nav a[href="/settings.html"]'),
    ).toBeVisible();
    await expect(page.locator('a[href="/webhooks.html"]')).toHaveCount(0);
    await expect(page.locator('a[aria-label="Webhooks"]')).toHaveCount(0);

    await page.setViewportSize(MOBILE_VIEWPORT);
    await page.getByRole('button', { name: /^More/ }).click();
    await expect(
      page.locator('dialog.more-sheet a[href="/settings.html"]'),
    ).toBeVisible();
    await expect(page.locator('a[aria-label="Webhooks"]')).toHaveCount(0);
  });

  for (const old of ['/webhooks.html', '/webhooks']) {
    test(`${old} lands on Settings, Repositories (#4029)`, async ({ page }) => {
      await page.goto(old);
      await expect(page).toHaveURL(/\/settings\.html#repositories$/);
      await expect(page.locator('#repositories')).toBeVisible();
      for (const colorScheme of ['light', 'dark'] as const) {
        await page.emulateMedia({ colorScheme });
        const { violations } = await new AxeBuilder({ page })
          .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
          .analyze();
        expect(violations, colorScheme).toEqual([]);
      }
    });
  }

  test('/main-branches.html still works: it sends you to the Branches page (#1279)', async ({
    page,
  }) => {
    await page.goto('/main-branches.html');
    await expect(page).toHaveURL(/\/$/);
    await expect(navLink(page, '/')).toHaveAttribute('aria-current', 'page');
  });

  // Signed in, as the describe's beforeEach has it: the layout counts here
  // too (#1261), so a link with nothing behind it is left out (#1228), and
  // no link is current since none of these pages is in the nav.
  for (const path of NO_SESSION_PAGES) {
    test(`${path} renders the nav without the empty links, and marks nothing current`, async ({
      page,
    }) => {
      await page.goto(path);

      for (const label of ALWAYS_THERE) {
        await expect(navLink(page, pathOf(label))).toBeVisible();
        await expect(navLink(page, pathOf(label))).not.toHaveAttribute(
          'aria-current',
          /.*/,
        );
      }
    });
  }
});

// Coverage for #645: a mobile bottom tab bar as a second nav surface,
// below the same breakpoint style.css already treats as "mobile" for
// the header (max-width: 760px, #6170) — see openspec/changes/mobile-bottom-nav/
// design.md - Decisions for why 390x844 (an iPhone-class width) exercises
// it and the default desktop viewport doesn't.
const MOBILE_VIEWPORT = { width: 390, height: 844 };

test.describe('mobile bottom tab bar', () => {
  // With releases (as here), Branches, PRs, Bots and Releases are tabs; Issues,
  // Insights and Settings live in the More sheet, and More is the current tab
  // on their pages (#7380).
  const IN_BAR = ['Branches', 'Pull requests', 'Bots', 'Releases'];
  test.beforeEach(async ({ page }) => {
    // A release in the data puts Releases on the bar, so Issues is in the sheet.
    await serveEveryPage(page);
  });
  for (const { path, label, tab } of NAV_PAGES) {
    test(`on ${path} at mobile width, the bar shows its tabs and only ${label} is current`, async ({
      page,
    }) => {
      await page.setViewportSize(MOBILE_VIEWPORT);
      await page.goto(path);

      const bar = page.locator('.bottom-nav-link');
      await expect(bar.filter({ hasText: 'More' })).toBeVisible();
      for (const other of linksOn(label)) {
        if (!IN_BAR.includes(other.label)) continue;
        await expect(
          page.locator(`.bottom-nav a[aria-label*="${other.tab}"]`),
        ).toBeVisible();
      }

      const current = IN_BAR.includes(label)
        ? page.locator(`.bottom-nav a[aria-label*="${tab}"]`)
        : page.getByRole('button', { name: /^More/ });
      await expect(current).toHaveAttribute('aria-current', 'page');
      await expect(page.locator('.bottom-nav-link[aria-current]')).toHaveCount(
        1,
      );

      // The header's own nav surface is the one this exact scenario
      // replaces at this width: still in the DOM, not visible.
      await expect(page.locator('.app-nav')).toBeHidden();
    });
  }

  test('at desktop width, the bottom tab bar is hidden and not in the tab order', async ({
    page,
  }) => {
    await page.goto('/');
    await expect(page.locator('.bottom-nav')).toBeHidden();
    await expect(page.locator('.app-nav')).toBeVisible();
  });

  test('More and the sheet rows are keyboard-reachable and Enter activates them', async ({
    page,
  }) => {
    await page.setViewportSize(MOBILE_VIEWPORT);
    await page.goto('/');

    const more = page.getByRole('button', { name: /^More/ });
    await more.focus();
    await page.keyboard.press('Enter');
    const settingsRow = page.locator(
      'dialog.more-sheet a[href="/settings.html"]',
    );
    await expect(settingsRow).toBeVisible();
    await settingsRow.focus();
    await expect(settingsRow).toBeFocused();

    await page.keyboard.press('Enter');
    await expect(page).toHaveURL(/\/settings\.html$/);
  });

  test('focus is visible on a bottom tab, same convention as the header nav', async ({
    page,
  }) => {
    await page.setViewportSize(MOBILE_VIEWPORT);
    await page.goto('/');

    const homeTab = page.locator('.bottom-nav a[href="/"]');
    await homeTab.focus();
    await expect(homeTab).toHaveCSS('outline-style', 'solid');
  });
});

test.describe('persistent top nav, first registered user', () => {
  test('there is no Admin icon even for the first registered user, and /admin.html is a 404', async ({
    page,
  }) => {
    await page.goto('/settings.html');
    await expect(page.locator('#admin-link')).toHaveCount(0);

    const res = await page.goto('/admin.html');
    expect(res?.status()).toBe(404);
  });
});
