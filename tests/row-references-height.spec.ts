import AxeBuilder from '@axe-core/playwright';
import { expect, type Page, type Route } from '@playwright/test';
import { fullDashboard } from './server-fields-helper';
import { test } from './server-fixture';

// A row's linked numbers sit on its labels line, so the row is as tall with
// one as with eight (#5888). The rest wait behind a "+N" button. Mocks
// /api/v1/dashboard only. Dummy data throughout.

const ago = (minutes: number) =>
  new Date(Date.now() - minutes * 60_000).toISOString();
const REPO = 'demo-owner/demo-repo';
const NONE = {
  passed: 0,
  running: 0,
  waiting: 0,
  failed: 0,
  skipped: 0,
  unknown: 0,
};

const linked = (number: number) => ({
  forge: 'github',
  repo: REPO,
  number,
  draft: false,
  pageUrl: `/pull-requests.html?pr=github/${REPO}/${number}`,
  ci: 'success',
  checks: { ...NONE, passed: 2 },
  awaitingWorkflowApproval: false,
  checksIncomplete: false,
});

const issue = (count: number) => ({
  forge: 'github',
  repo: REPO,
  number: 24,
  title: 'Keep the row one height whatever it links',
  url: 'https://example.com/issues/24',
  author: 'demo-user',
  labels: [
    { name: 'bug', color: 'd73a4a' },
    { name: 'topic/web', color: '0075ca' },
  ],
  createdAt: ago(60),
  updatedAt: ago(5),
  linkedPullRequests: Array.from({ length: count }, (_, i) => linked(100 + i)),
  referencedByPullRequests: [],
  shippedIn: [],
});

async function open(page: Page, count: number) {
  await page.route('**/api/v1/dashboard/stream*', (route) => route.abort());
  await page.route('**/api/v1/dashboard*', (route: Route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify(fullDashboard([], [issue(count)])),
    }),
  );
  await page.goto('/issues.html');
  const row = page.locator('#issue-rows .row');
  await expect(row).toHaveCount(1);
  return row;
}

const heightOf = async (row: ReturnType<Page['locator']>) => {
  await row.page().evaluate(() => document.fonts.ready);
  return (await row.boundingBox())?.height ?? 0;
};

// At 390px the numbers wrap onto more lines (AC 6), so one number is shorter
// than three there; at 1280px they all fit on the labels line.
test.describe('at 1280px', () => {
  test.use({ viewport: { width: 1280, height: 900 } });

  test('one reference makes the row no shorter than eight', async ({
    page,
  }) => {
    const one = await heightOf(await open(page, 1));
    expect(await heightOf(await open(page, 8))).toBeCloseTo(one, 2);
  });
});

for (const width of [1280, 390]) {
  test.describe(`at ${width}px`, () => {
    test.use({ viewport: { width, height: 900 } });

    test('a row is as tall with eight references as with three, the +N adds none', async ({
      page,
    }) => {
      const three = await heightOf(await open(page, 3));
      const row = await open(page, 8);
      await expect(row.locator('.linked-pr')).toHaveCount(3);
      await expect(row.locator('.linked-pr-more')).toHaveText('+5');
      expect(await heightOf(row)).toBeCloseTo(three, 2);
    });

    test('the numbers are 24px targets (44px on a phone), none overflows, and axe is clean', async ({
      page,
    }) => {
      const row = await open(page, 8);
      const targets = row.locator('.linked-pr, .linked-pr-more');
      for (const box of await targets.evaluateAll((els) =>
        els.map((el) => el.getBoundingClientRect().height),
      ))
        expect(box).toBeGreaterThanOrEqual(width === 390 ? 44 : 24);
      const over = await page.evaluate(
        () => document.documentElement.scrollWidth > window.innerWidth,
      );
      expect(over).toBe(false);
      const results = await new AxeBuilder({ page })
        .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
        .analyze();
      expect(results.violations).toEqual([]);
    });
  });
}
