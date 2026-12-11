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

// The two markers on a menu pill (#4656): an amber up arrow for a pull request
// behind its base, a red conflict glyph for one in conflict, no numbers, on
// every page that has a pill. Which counts the server sends is proved by the Go
// fixture and the table-driven helper tests, and the words by nav-labels.test.ts.
// This file holds only what needs the assembled page: where the glyphs sit and
// that nothing outgrows the width, forced colours, and axe over the real header
// and tab bar. No lower layer can see layout, system colours or computed names.
// https://github.com/alrayyes/forge-dashboard/issues/4656

const part = (total: number, failed: number, extra = {}) => ({
  total,
  failed,
  running: 0,
  passed: total - failed,
  cancelled: 0,
  noChecks: 0,
  awaitingApproval: 0,
  behindBase: 0,
  inConflict: 0,
  ...extra,
});

async function open(page: Page, size: { width: number; height: number }) {
  const branches = mainBranchPageFor(5, 0);
  await page.route('**/api/v1/dashboard/stream*', (r) => r.abort());
  await page.route('**/api/v1/dashboard*', (r) =>
    r.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify(
        dashboardBody({
          generatedAt: new Date().toISOString(),
          forges: [forgeHealth('github')],
          pullRequests: [],
          issues: [],
          openIssueCount: 4,
          firstRefreshDone: true,
          repos: [],
          hiddenDrafts: 0,
          autoMerged: [],
          queuedActions: [],
          readIntervalSeconds: 30,
          recentlyStarted: false,
          hideDependencyDashboard: false,
          ignoredTitlesSet: false,
          ...draftFields({ pullRequests: 0, releases: 0, bots: 0 }),
          ...branchFields({
            ...branches,
            branches: branches.branches.map((b) => ({
              ...b,
              checks: { ...b.checks, unknown: 0 },
            })),
          }),
          ...countFields({
            pullRequests: part(8, 2, { behindBase: 1, inConflict: 1 }),
            issues: { total: 4 },
            releases: part(3, 0, { inConflict: 2 }),
            bots: part(12, 1, { behindBase: 4 }),
          }),
        }),
      ),
    }),
  );
  await page.setViewportSize(size);
  await page.goto('/settings.html');
  await expect(
    page.locator('.nav-marker').filter({ visible: true }).first(),
  ).toBeVisible();
}

const sideways = (page: Page) =>
  page.evaluate(() => document.documentElement.scrollWidth - innerWidth);

const SIZES = [
  { width: 320, height: 800 },
  { width: 390, height: 800 },
  { width: 1280, height: 800 },
] as const;

// What each page's pill shows, in the order the markers sit.
const MARKERS: Record<string, string[]> = {
  '/pull-requests.html': ['conflict', 'behind'],
  '/releases.html': ['conflict'],
  '/bots.html': ['behind'],
};

for (const size of SIZES) {
  test.describe(`${size.width}px`, () => {
    test('every pill with a fact draws its markers, conflict first, with no numbers', async ({
      page,
    }) => {
      await open(page, size);
      const nav = size.width > 760 ? '.app-nav' : '.bottom-nav';
      // On a phone the Releases row sits in the More sheet, which opens first.
      if (size.width <= 760)
        await page.getByRole('button', { name: /^More/ }).click();
      for (const [href, kinds] of Object.entries(MARKERS)) {
        const where =
          size.width <= 760 && href === '/releases.html' ? '.more-sheet' : nav;
        const markers = page.locator(`${where} a[href="${href}"] .nav-marker`);
        await expect(markers).toHaveCount(kinds.length);
        for (const [i, kind] of kinds.entries()) {
          await expect(markers.nth(i)).toHaveClass(
            new RegExp(`nav-marker-${kind}`),
          );
          await expect(markers.nth(i).locator('svg')).toBeVisible();
          expect((await markers.nth(i).textContent())?.trim()).toBe('');
        }
      }
      // Branches and Issues carry no such facts.
      await expect(page.locator(`${nav} a[href="/"] .nav-marker`)).toHaveCount(
        0,
      );
    });

    test('the link says the counts in words, and the pill stays aria-hidden', async ({
      page,
    }) => {
      await open(page, size);
      const nav = size.width > 760 ? '.app-nav' : '.bottom-nav';
      const link = page.locator(`${nav} a[href="/pull-requests.html"]`);
      await expect(link).toHaveAttribute(
        'aria-label',
        /1 in conflict, 1 behind the base branch$/,
      );
      await expect(link.locator('.nav-pills')).toHaveAttribute(
        'aria-hidden',
        'true',
      );
      if (size.width > 760) {
        await expect(link).toHaveAttribute(
          'title',
          'Pull requests, 8 total, 2 failing, 6 passing, 1 in conflict, 1 behind the base branch',
        );
      }
    });

    for (const scheme of ['light', 'dark'] as const) {
      test(`axe is clean and nothing scrolls sideways, ${scheme}`, async ({
        page,
      }) => {
        await page.emulateMedia({ colorScheme: scheme });
        await open(page, size);
        const results = await new AxeBuilder({ page })
          .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
          .analyze();
        expect(results.violations).toEqual([]);
        expect(await sideways(page)).toBeLessThanOrEqual(0);
      });
    }

    test('forced colours keep every marker visible with its glyph', async ({
      page,
    }) => {
      await page.emulateMedia({ forcedColors: 'active' });
      await open(page, size);
      const markers = page.locator('.nav-marker').filter({ visible: true });
      expect(await markers.count()).toBeGreaterThan(0);
      for (const marker of await markers.all()) {
        const [color, background] = await marker.evaluate((el) => {
          const style = getComputedStyle(el);
          return [style.color, style.backgroundColor];
        });
        expect(color).not.toBe(background);
        const box = await marker.locator('svg').boundingBox();
        expect(box?.width).toBeGreaterThan(0);
      }
    });

    test('at 400% text the navigation stays inside the width', async ({
      page,
    }) => {
      await open(page, size);
      await page.addStyleTag({
        content: 'html { font-size: 400% !important; }',
      });
      await page.evaluate(() => document.fonts.ready);
      // The navigation only: other pages' content has its own reflow specs.
      const out = await page.evaluate(() =>
        [
          ...document.querySelectorAll(
            '.app-nav, .app-nav *, .bottom-nav, .bottom-nav *',
          ),
        ]
          .filter((el) => {
            const r = el.getBoundingClientRect();
            return r.width > 0 && (r.right > innerWidth + 0.5 || r.left < -0.5);
          })
          .map((el) => `${el.tagName}.${el.className}`),
      );
      expect(out).toEqual([]);
    });
  });
}
