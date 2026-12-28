import AxeBuilder from '@axe-core/playwright';
import { expect, type Locator, type Page, type Route } from '@playwright/test';
import { forgeHealth } from './forge-health-helper';
import { mainBranchesBody } from './main-branches-body-helper';
import { branchFields } from './nav-counts-helper';
import { fullDashboard } from './server-fields-helper';
import { test } from './server-fixture';

// #5896: each overview page is one panel, read top down: the header, then the
// search row (Search, Sort, Group, Filters, Clear filters), then the rows.
// Main branches has no Group.
// https://github.com/alrayyes/forge-dashboard/issues/5896

const now = () => new Date().toISOString();

const pr = (number: number, kind?: string) => ({
  forge: 'github',
  repo: `example-org/repo-${number}`,
  number,
  title: `Pull request ${number}`,
  url: `https://example.com/${number}`,
  author: 'sam-example',
  draft: false,
  ci: 'success',
  labels: [],
  createdAt: now(),
  updatedAt: now(),
  mergeStatus: 'mergeable',
  allowedActions: [{ action: 'merge' }, { action: 'close' }],
  kind: kind ?? 'regular',
  behind: false,
});

const issue = (number: number) => ({
  forge: number === 1 ? 'github' : 'forgejo',
  repo: `example-org/repo-${number}`,
  number,
  title: `Issue ${number}`,
  url: `https://example.com/issues/${number}`,
  author: 'sam-example',
  labels: [],
  createdAt: now(),
  updatedAt: now(),
});

const MILESTONE = {
  number: 1,
  title: 'v2.0',
  state: 'open',
  dueOn: null,
  url: 'https://example.com/milestone/1',
  openCount: 2,
  closedCount: 1,
};

const branch = (name: string) => ({
  forge: 'github',
  fullName: `example-org/${name}`,
  url: `https://example.com/${name}`,
  branch: 'main',
  status: 'passed',
  commit: {
    sha: 'd98f3c2',
    subject: 'fix: a change',
    author: 'sam-example',
    committedAt: now(),
  },
  failingJobs: [],
  finishedAt: now(),
  durationSeconds: 60,
  runUrl: `https://example.com/${name}/runs/1`,
  queuedOnly: false,
  checks: {
    passed: 0,
    running: 0,
    waiting: 0,
    failed: 0,
    skipped: 0,
    unknown: 0,
  },
  latestRelease: null,
  staleSince: null,
});

async function serve(page: Page, kind?: string, milestone = false) {
  const prs = [pr(1, kind), pr(2, kind)];
  const issues = [issue(1), issue(2)].map((i) =>
    milestone ? { ...i, milestone: MILESTONE } : i,
  );
  const branches = mainBranchesBody({
    generatedAt: now(),
    forges: [forgeHealth('github', { repoCount: 2 })],
    counts: { failed: 0, running: 0, none: 0, passed: 2, total: 2 },
    branches: [branch('shop'), branch('docs')],
  });
  const answer = (route: Route) =>
    route.fulfill({
      json: {
        ...fullDashboard(prs, issues),
        forges: [forgeHealth('github'), forgeHealth('forgejo')],
        ...branchFields(branches),
      },
    });
  await page.route('**/api/v1/dashboard/stream*', (r: Route) => r.abort());
  await page.route('**/api/v1/dashboard*', answer);
  await page.route('**/api/v1/dashboard/refresh*', answer);
  await page.route('**/api/v1/main-branches*', (r: Route) =>
    r.fulfill({ json: branches }),
  );
}

const ACTIONS = ['#filters-button', '#clear-filters-button'];
const LIST = [
  '#title-filter',
  '#pr-sort-select',
  '#shared-group-select',
  ...ACTIONS,
];
const PAGES = [
  { path: '/pull-requests.html', parts: LIST },
  { path: '/issues.html', parts: LIST },
  // Releases has its own search and filters, with Sort in the header (#8065).
  {
    path: '/releases.html',
    kind: 'release',
    parts: ['#releases-search', ...ACTIONS],
  },
  { path: '/bots.html', kind: 'dependency', parts: LIST },
  { path: '/', parts: ['#mb-search', '#mb-sort-select', ...ACTIONS] },
];

for (const p of PAGES) {
  for (const width of [390, 768, 1280]) {
    test(`${p.path} at ${width}px: header, then ${p.parts.join(', ')}, then rows`, async ({
      page,
    }) => {
      await page.setViewportSize({ width, height: 900 });
      await serve(page, p.kind);
      await page.goto(p.path);
      for (const part of p.parts) {
        await expect(page.locator(part)).toBeVisible();
      }

      // DOM order is the Tab and reading order. Each control sits below the
      // heading, on the search row and in none of the header's.
      const found = await page.evaluate(
        (parts) =>
          [
            ...document.querySelectorAll<HTMLElement>(
              ['h1', ...parts].join(', '),
            ),
          ].map((el) => ({
            name: el.id ? `#${el.id}` : el.tagName.toLowerCase(),
            inHeader: el.closest('.board-head') !== null,
          })),
        p.parts,
      );
      expect(found.map((f) => f.name)).toEqual(['h1', ...p.parts]);
      expect(found.slice(1).filter((f) => f.inHeader)).toEqual([]);

      // Where the eye meets them: top to bottom, then left to right.
      const boxes = [];
      for (const part of p.parts) {
        boxes.push(await page.locator(part).boundingBox());
      }
      for (let i = 1; i < boxes.length; i++) {
        const before = boxes[i - 1] as { x: number; y: number; height: number };
        const box = boxes[i] as { x: number; y: number };
        const sameLine = Math.abs(box.y - before.y) < before.height / 2;
        expect(sameLine ? box.x > before.x : box.y > before.y).toBe(true);
      }

      const overflow = await page.evaluate(
        () => document.documentElement.scrollWidth - window.innerWidth,
      );
      expect(overflow).toBeLessThanOrEqual(0);
      const results = await new AxeBuilder({ page })
        .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
        .analyze();
      expect(results.violations).toEqual([]);

      // The same scan with the filters the other way: shut in place above
      // phone width, open in the sheet on a phone.
      await page.locator('#filters-button').click();
      await expect(page.locator('#filters-button')).toHaveAttribute(
        'aria-expanded',
        String(width === 390),
      );
      const other = await new AxeBuilder({ page })
        .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
        .analyze();
      expect(other.violations).toEqual([]);
    });
  }
}

// Whether the filters are open when <body> appears, before any of the app's
// own script has run: what the first paint shows.
async function watchFirstPaint(page: Page) {
  await page.addInitScript(() => {
    new MutationObserver((_, observer) => {
      if (!document.body) return;
      observer.disconnect();
      document.documentElement.dataset.firstPaint = String(
        document.documentElement.hasAttribute('data-filters-open'),
      );
    }).observe(document, { childList: true, subtree: true });
  });
}

test.describe('on a first visit', () => {
  test.use({ filtersLeftOpen: false });

  // Only a browser can tell: the stylesheet folds the rows, and the setting has
  // to be read before the first paint of the next document.
  test('the filters are shut, open in place, and stay open over a reload and on every page', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1280, height: 900 });
    await serve(page);
    await watchFirstPaint(page);
    await page.goto('/pull-requests.html');
    const button = page.getByRole('button', { name: /^Filters/ });
    const pills = page.locator('.filter-bar .quick-pill:visible');
    await expect(button).toHaveAttribute('aria-expanded', 'false');
    await expect(pills).toHaveCount(0);

    await button.press('Enter');

    await expect(button).toHaveAttribute('aria-expanded', 'true');
    await expect(pills.first()).toBeVisible();
    await expect(page.locator('#filter-sheet')).toBeHidden();

    await page.reload();

    await expect(button).toHaveAttribute('aria-expanded', 'true');
    await expect(page.locator('html')).toHaveAttribute(
      'data-first-paint',
      'true',
    );

    await page.goto('/');
    await expect(button).toHaveAttribute('aria-expanded', 'true');
    await button.click();
    await expect(pills).toHaveCount(0);
    await page.goto('/issues.html');
    await expect(button).toHaveAttribute('aria-expanded', 'false');
  });

  test('a phone opens the sheet, and it is shut again after a reload', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await serve(page);
    await page.goto('/pull-requests.html');
    const button = page.locator('#filters-button');

    await button.click();
    await expect(page.locator('#filter-sheet')).toBeVisible();
    await page.reload();

    await expect(button).toHaveAttribute('aria-expanded', 'false');
    await expect(page.locator('#filter-sheet')).toBeHidden();
  });
});

// Criterion 8: a phone's search row is three lines, so Sort and Group share
// one, and the choice picked in each isn't cut off. Without milestones the
// option reads "Group by milestone (no milestones)", the widest there is.
async function spareWidth(select: Locator) {
  return select.evaluate((el: HTMLSelectElement) => {
    const style = getComputedStyle(el);
    const pen = document.createElement('canvas').getContext('2d');
    if (!pen) return Number.NaN;
    pen.font = style.font;
    return (
      el.clientWidth -
      Number.parseFloat(style.paddingLeft) -
      Number.parseFloat(style.paddingRight) -
      pen.measureText(el.selectedOptions[0]?.text ?? '').width
    );
  });
}

for (const p of PAGES.filter((q) => q.parts === LIST)) {
  for (const width of [380, 390]) {
    for (const milestone of [false, true]) {
      const data = milestone ? 'a milestone' : 'no milestone';
      test(`${p.path} at ${width}px with ${data}: Sort and Group share a line`, async ({
        page,
      }) => {
        await page.setViewportSize({ width, height: 844 });
        await serve(page, p.kind, milestone);
        await page.goto(p.path);
        const sort = page.locator('#pr-sort-select');
        const group = page.locator('#shared-group-select');
        await expect(sort).toBeVisible();
        await expect(group).toBeVisible();
        if (milestone && p.path === '/issues.html') {
          await group.selectOption('milestone');
        }

        const [a, b] = [await sort.boundingBox(), await group.boundingBox()];
        expect(b?.y).toBe(a?.y);
        expect(await spareWidth(sort)).toBeGreaterThanOrEqual(0);
        expect(await spareWidth(group)).toBeGreaterThanOrEqual(0);
      });
    }
  }
}

// Criterion 8's tablet: line two ends with Filters and Clear filters, at the
// row's right edge, on all five pages.
for (const p of PAGES) {
  for (const width of [761, 768, 999]) {
    test(`${p.path} at ${width}px: Filters and Clear filters end line two`, async ({
      page,
    }) => {
      await page.setViewportSize({ width, height: 900 });
      await serve(page, p.kind);
      await page.goto(p.path);
      const clear = page.locator('#clear-filters-button');
      await expect(clear).toBeVisible();
      const [search, filters, end] = [
        await page.locator(p.parts[0] as string).boundingBox(),
        await page.locator('#filters-button').boundingBox(),
        await clear.boundingBox(),
      ] as { x: number; y: number; width: number; height: number }[];

      expect(end.y).toBeGreaterThan(search.y);
      expect(Math.abs(end.y - filters.y)).toBeLessThan(end.height / 2);
      expect(
        Math.abs(end.x + end.width - (search.x + search.width)),
      ).toBeLessThanOrEqual(1);
    });
  }
}
