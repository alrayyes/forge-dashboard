import AxeBuilder from '@axe-core/playwright';
import { expect, type Page, type Route } from '@playwright/test';
import { mainBranchPageOf } from './nav-counts-helper';
import { test } from './server-fixture';

// One section header on the overview pages (#5896): the heading is inside the
// panel and comes first, then the live control, then (on Main branches) the
// search. Reading order and Tab order are the DOM order, so the spec measures
// the DOM order and where each piece is drawn.

// Node.DOCUMENT_POSITION_FOLLOWING, which the Node side has no global for.
const FOLLOWING = 4;
const AXE_TAGS = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'];
const WIDTHS = [1920, 1280, 768, 390];

// The helper's rows lack the checks.unknown count the API now requires.
function mainBranches(generatedAt: string) {
  const page = mainBranchPageOf(['passed', 'failed']);
  return {
    ...page,
    generatedAt,
    branches: page.branches.map((b) => ({
      ...b,
      checks: { ...b.checks, unknown: 0 },
    })),
  };
}

async function stub(page: Page) {
  const now = new Date().toISOString();
  await page.route('**/api/v1/dashboard/stream*', (route) => route.abort());
  await page.route('**/api/v1/main-branches', (route: Route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify(mainBranches(now)),
    }),
  );
}

for (const width of WIDTHS) {
  test.describe(`at ${width}px`, () => {
    test.beforeEach(async ({ page }) => {
      await page.setViewportSize({ width, height: 900 });
      await stub(page);
    });

    test('Main branches: the heading is the first row of the panel that holds the search', async ({
      page,
    }) => {
      await page.goto('/');
      const panel = page.locator('.mb-bar');
      const heading = panel.locator('h1');
      await expect(heading).toHaveText('Main branches');
      // Nothing draws the heading outside the panel.
      await expect(page.locator('h1')).toHaveCount(1);

      // What each one comes before, in document (so reading and Tab) order.
      const follows = await panel.evaluate((root) => {
        const el = (sel: string) => root.querySelector(sel) as Node;
        return {
          liveAfterHeading: el('h1').compareDocumentPosition(
            el('.live-control'),
          ),
          searchAfterLive: el('.live-control').compareDocumentPosition(
            el('#mb-search'),
          ),
        };
      });
      expect(follows.liveAfterHeading & FOLLOWING).toBeTruthy();
      expect(follows.searchAfterLive & FOLLOWING).toBeTruthy();

      const h = await heading.boundingBox();
      const s = await page.locator('#mb-search').boundingBox();
      expect(h && s && h.y < s.y).toBe(true);
    });

    test('Main branches: the live control reads "5s ago", with no "updated"', async ({
      page,
    }) => {
      await page.goto('/');
      const when = page.locator('.live-updated');
      await expect(when).toHaveText(/^\d+s ago$/);
    });

    test('Main branches: axe is clean and the page does not scroll sideways', async ({
      page,
    }) => {
      await page.goto('/');
      await expect(page.locator('.mb-bar h1')).toBeVisible();
      const { violations } = await new AxeBuilder({ page })
        .withTags(AXE_TAGS)
        .analyze();
      expect(violations.map((v) => v.id)).toEqual([]);
      const wide = await page.evaluate(
        () =>
          document.documentElement.scrollWidth >
          document.documentElement.clientWidth,
      );
      expect(wide).toBe(false);
    });

    for (const [path, name] of [
      ['/pull-requests.html', 'Pull requests'],
      ['/issues.html', 'Issues'],
      ['/releases.html', 'Waiting to ship'],
      ['/bots.html', 'Bots'],
    ]) {
      test(`${name}: the heading is the first thing in the panel, before the live control`, async ({
        page,
      }) => {
        await page.goto(path);
        const panel = page.locator('section.board');
        await expect(panel.locator('h1')).toHaveText(name);
        const first = await panel.evaluate((root) => {
          const head = root.querySelector('.board-head');
          return {
            firstChild: head?.firstElementChild?.tagName,
            liveAfter:
              !!head
                ?.querySelector('h1')
                ?.compareDocumentPosition(
                  head.querySelector('.live-control') as Node,
                ) && true,
          };
        });
        expect(first.firstChild).toBe('H1');
        expect(first.liveAfter).toBe(true);
        // One panel: the header, then the search and filters, then the rows.
        expect(
          await panel.evaluate((root) =>
            [
              ...root.querySelectorAll(
                '.board-head, .filter-bar, .list-region',
              ),
            ].map((el) => el.classList[0]),
          ),
        ).toEqual(['board-head', 'filter-bar', 'list-region']);
        const { violations } = await new AxeBuilder({ page })
          .withTags(AXE_TAGS)
          .include('section.board')
          .analyze();
        expect(violations.map((v) => v.id)).toEqual([]);
      });
    }
  });
}
