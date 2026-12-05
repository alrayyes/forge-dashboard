import AxeBuilder from '@axe-core/playwright';
import { expect, type Page, type Route } from '@playwright/test';
import { dashboardBody } from './dashboard-body-helper';
import { test } from './server-fixture';

// The Forge pills in Settings, Repositories are never clipped, and the Forge
// row, the search field and the Sort select share one width.
// https://github.com/alrayyes/forge-dashboard/issues/4855
// https://github.com/alrayyes/forge-dashboard/issues/4868

const repo = (
  forge: string,
  name: string,
  extra: Record<string, unknown> = {},
) => ({
  forge,
  fullName: `alrayyes/${name}`,
  hasWebhook: true,
  canManageWebhooks: true,
  ignored: false,
  ignoredPRs: false,
  ignoredIssues: false,
  autoUpdateBranch: false,
  rebaseBots: false,
  ...extra,
});

async function open(page: Page, width: number, scheme: 'light' | 'dark') {
  await page.setViewportSize({ width, height: 800 });
  await page.emulateMedia({ colorScheme: scheme });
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
          forges: [],
          pullRequests: [],
          issues: [],
          repos: [
            // The values differ, so every group has something to offer.
            repo('github', 'app', { autoUpdateBranch: true }),
            repo('forgejo', 'wiki', { rebaseBots: true }),
            repo('gitlab', 'tools'),
            repo('gitea', 'docs'),
            repo('gogs', 'site'),
            repo('github', 'old', { ignored: true, ignoredPRs: true }),
          ],
        }),
      ),
    }),
  );
  await page.goto('/settings.html#repositories');
  await page.locator('.filter-bar .filter-pill').first().waitFor();
}

for (const scheme of ['light', 'dark'] as const) {
  for (const width of [320, 390, 768, 1280]) {
    for (const zoom of [100, 175]) {
      test(`${width}px, ${zoom}% text, ${scheme}: pills fit the filter box`, async ({
        page,
      }) => {
        await open(page, width, scheme);
        if (zoom !== 100) {
          await page.addStyleTag({
            content: `html { font-size: ${zoom}% !important; }`,
          });
        }
        const pills = page.locator('.filter-bar .filter-pill');
        // Six Forge pills and the three each of Ignored, Auto-update and
        // Rebase bots.
        expect(await pills.count()).toBe(15);
        if (width === 320 && zoom === 175) {
          // Five forges at the narrowest width and largest text must wrap
          // inside the Forge group, so the spec keeps exercising the wrapped
          // layout. The groups stack anyway, so look at one group only.
          const rows = new Set<number>();
          const forgePills = page.locator(
            '.filter-bar .forge-scroll >> nth=0 >> .filter-pill',
          );
          expect(await forgePills.count()).toBe(6);
          for (const pill of await forgePills.all()) {
            // Centre, not top: a pill whose label wraps is taller and the
            // row centres it, so tops can differ within one row.
            const b = (await pill.boundingBox())!;
            rows.add(Math.round((b.y + b.height / 2) / 4));
          }
          expect(rows.size).toBeGreaterThan(1);
        }
        for (const pill of await pills.all()) {
          // Re-read both boxes each time: focusing a pill can scroll the page.
          const bar = (await page.locator('.filter-bar').boundingBox())!;
          const box = (await pill.boundingBox())!;
          expect(box.x).toBeGreaterThanOrEqual(bar.x - 0.5);
          expect(box.x + box.width).toBeLessThanOrEqual(
            bar.x + bar.width + 0.5,
          );
          await pill.focus();
          await expect(pill).toBeFocused();
          // The focus ring (outline plus offset) stays inside the box too.
          const reach = await pill.evaluate((el) => {
            const cs = getComputedStyle(el);
            return (
              Number.parseFloat(cs.outlineWidth) +
              Number.parseFloat(cs.outlineOffset)
            );
          });
          expect(reach).toBeGreaterThan(0);
          expect(box.x - reach).toBeGreaterThanOrEqual(bar.x - 0.5);
          expect(box.x + box.width + reach).toBeLessThanOrEqual(
            bar.x + bar.width + 0.5,
          );
          expect(box.y - reach).toBeGreaterThanOrEqual(bar.y - 0.5);
          expect(box.y + box.height + reach).toBeLessThanOrEqual(
            bar.y + bar.height + 0.5,
          );
        }
        // The bar itself never scrolls sideways. The page-wide width is pinned
        // in repositories-table-reflow.spec.ts.
        expect(
          await page
            .locator('.filter-bar')
            .evaluate((el) => el.scrollWidth <= el.clientWidth),
        ).toBe(true);
        // No ancestor up to the bar scrolls or clips the pills sideways.
        const clips = await page
          .locator('.filter-bar .filter-group')
          .evaluateAll((els) =>
            els.some((el) => {
              for (let n: Element | null = el; n; n = n.parentElement) {
                if (n.classList.contains('filter-bar')) return false;
                if (n.scrollWidth > n.clientWidth + 1) return true;
                if (getComputedStyle(n).overflowX !== 'visible') return true;
              }
              return false;
            }),
          );
        expect(clips).toBe(false);
      });
    }

    test(`${width}px, ${scheme}: six controls share one width, axe clean`, async ({
      page,
    }) => {
      await open(page, width, scheme);
      if (width <= 760) {
        const boxes = await Promise.all(
          [
            '.filter-bar .forge-scroll >> nth=0',
            '.filter-bar .forge-scroll >> nth=1',
            '.filter-bar .forge-scroll >> nth=2',
            '.filter-bar .forge-scroll >> nth=3',
            '.filter-bar .search-field',
            '.filter-bar .repositories-sort',
          ].map(async (s) => (await page.locator(s).boundingBox())!),
        );
        const left = boxes[0].x;
        const right = boxes[0].x + boxes[0].width;
        for (const b of boxes) {
          expect(Math.abs(b.x - left)).toBeLessThanOrEqual(0.5);
          expect(Math.abs(b.x + b.width - right)).toBeLessThanOrEqual(0.5);
        }
      }
      const results = await new AxeBuilder({ page })
        .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
        .analyze();
      expect(results.violations).toEqual([]);
    });
  }
}
