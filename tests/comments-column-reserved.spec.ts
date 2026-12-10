import AxeBuilder from '@axe-core/playwright';
import { expect, type Page, type Route } from '@playwright/test';
import { fullDashboard } from './server-fields-helper';
import { test } from './server-fixture';

// A row without a comments pill keeps the comments column's width, empty, so
// its author, check pill and action sit at the same x as in a row with one.
// Pull requests and Bots share the row; Issues have no comments pill and must
// line up too.

const MERGE = {
  allowedActions: [{ action: 'merge', primary: true }, { action: 'close' }],
};
const COMMENTS = { reviewComments: 4, unresolvedThreads: 1 };

function pr(number: number, over: Record<string, unknown> = {}) {
  return {
    forge: 'github',
    repo: 'example-org/api-gateway',
    number,
    title: `Pull request ${number}`,
    url: `https://example.com/pull/${number}`,
    author: 'demo-user',
    draft: false,
    ci: 'success',
    checks: { passed: 13 },
    labels: [],
    createdAt: new Date(Date.now() - 86_400_000).toISOString(),
    updatedAt: new Date(Date.now() - number * 1000).toISOString(),
    mergeStatus: 'mergeable',
    behind: false,
    kind: 'regular',
    ...MERGE,
    ...over,
  };
}

const bot = (number: number, over: Record<string, unknown> = {}) =>
  pr(number, { author: 'renovate[bot]', kind: 'dependency', ...over });

const issue = (number: number) => ({
  forge: 'github',
  repo: 'example-org/api-gateway',
  number,
  title: `Issue ${number}`,
  url: `https://example.com/issues/${number}`,
  author: `author-${number}`,
  state: 'open',
  createdAt: new Date(Date.now() - 86_400_000).toISOString(),
  updatedAt: new Date(Date.now() - number * 1000).toISOString(),
});

const PAGES = [
  {
    name: 'Pull requests',
    path: '/pull-requests.html',
    rows: '#pr-rows > .row',
    prs: [
      pr(1, COMMENTS),
      pr(2),
      pr(3, COMMENTS),
      pr(4, { allowedActions: [{ action: 'close' }] }),
    ],
    issues: [],
  },
  {
    name: 'Bots',
    path: '/bots.html',
    rows: '#pr-rows > .row',
    prs: [bot(10, COMMENTS), bot(11), bot(12, COMMENTS), bot(13)],
    issues: [],
  },
  {
    name: 'Issues',
    path: '/issues.html',
    rows: '#issue-rows > .row',
    prs: [],
    issues: [issue(20), issue(21), issue(22)],
  },
];

const CELLS = [
  '.author',
  '.activity',
  '.ci-pill',
  '.row-action-bar .row-action',
  '.go',
];

async function open(page: Page, width: number, p: (typeof PAGES)[number]) {
  await page.setViewportSize({ width, height: 1000 });
  await page.route('**/api/v1/dashboard*', (route: Route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify(fullDashboard(p.prs as never, p.issues as never)),
    }),
  );
  await page.goto(p.path);
  const count = p.prs.length || p.issues.length;
  await expect(page.locator(p.rows)).toHaveCount(count);
  await page.evaluate(async () => {
    await document.fonts.ready;
    await new Promise((d) =>
      requestAnimationFrame(() => requestAnimationFrame(d)),
    );
  });
}

for (const p of PAGES) {
  test.describe(p.name, () => {
    test('author, check and action columns line up with and without a comments pill', async ({
      page,
    }) => {
      await open(page, 1280, p);
      const lefts = await page.locator(p.rows).evaluateAll(
        (rows, cells) =>
          rows.map((r) =>
            Object.fromEntries(
              cells.flatMap((c) => {
                const e = r.querySelector(c);
                const b = e?.getBoundingClientRect();
                return b && b.width > 0
                  ? [[c, Math.round(b.left * 2) / 2]]
                  : [];
              }),
            ),
          ),
        CELLS,
      );
      for (const cell of CELLS) {
        const xs = lefts.filter((l) => cell in l).map((l) => l[cell]);
        if (!xs.length) continue;
        expect(new Set(xs).size, `${cell} x per row: ${xs.join(', ')}`).toBe(1);
      }
      expect(lefts.some((l) => '.author' in l || '.activity' in l)).toBe(true);
    });

    for (const width of [768, 390]) {
      test(`${width}px: no sideways overflow and no axe violations`, async ({
        page,
      }) => {
        await open(page, width, p);
        const over = await page.evaluate(
          () => document.documentElement.scrollWidth - window.innerWidth,
        );
        expect(over).toBeLessThanOrEqual(0);
        const res = await new AxeBuilder({ page }).analyze();
        expect(res.violations).toEqual([]);
      });
    }
  });
}
