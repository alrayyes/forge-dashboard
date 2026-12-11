import AxeBuilder from '@axe-core/playwright';
import { expect, type Page, type Route } from '@playwright/test';
import { fullDashboard } from './server-fields-helper';
import { test } from './server-fixture';

// https://github.com/alrayyes/forge-dashboard/issues/5890
//
// Every label is the outlined chip with the forge's colour as a dot. Two show
// on the row and a counted "+N" opens the rest. Why a browser: the row's height
// at two widths, the popover in the top layer and its focus return, and axe on
// real colours cannot be seen in a component test or a unit test.

const NOW = new Date().toISOString();
const COLORS = ['d73a4a', '0075ca', 'fbca04', '0b0f14', 'ffffff'];

function labels(count: number) {
  return Array.from({ length: count }, (_, i) => ({
    name: i === 0 ? 'kind/bug' : `label-${i}`,
    color: COLORS[i % COLORS.length],
  }));
}

const pr = (number: number, count: number, author = 'alice') => ({
  forge: 'github',
  repo: 'alrayyes/forge-dashboard',
  number,
  title: `Pull request ${number}`,
  url: `https://example.com/pull/${number}`,
  author,
  draft: false,
  ci: 'success',
  labels: labels(count),
  createdAt: NOW,
  updatedAt: NOW,
  mergeStatus: 'mergeable',
  behind: false,
  kind: author.includes('[bot]') ? 'dependency' : 'regular',
});
const issue = (number: number, count: number) => ({
  forge: 'github',
  repo: 'alrayyes/forge-dashboard',
  number,
  title: `Issue ${number}`,
  url: `https://example.com/issues/${number}`,
  author: 'alice',
  labels: labels(count),
  createdAt: NOW,
  updatedAt: NOW,
});

const PAGES = [
  {
    name: 'Pull requests',
    path: '/pull-requests.html',
    rows: '#pr-rows',
    body: (counts: number[]) => ({
      pullRequests: counts.map((c, i) => pr(i + 1, c)),
      issues: [],
    }),
  },
  {
    name: 'Bots',
    path: '/bots.html',
    rows: '#pr-rows',
    body: (counts: number[]) => ({
      pullRequests: counts.map((c, i) => pr(i + 1, c, 'dependabot[bot]')),
      issues: [],
    }),
  },
  {
    name: 'Issues',
    path: '/issues.html',
    rows: '#issue-rows',
    body: (counts: number[]) => ({
      pullRequests: [],
      issues: counts.map((c, i) => issue(i + 1, c)),
    }),
  },
] as const;

async function open(
  page: Page,
  p: (typeof PAGES)[number],
  counts: number[],
  width: number,
  scheme: 'light' | 'dark' = 'light',
) {
  await page.setViewportSize({ width, height: 900 });
  await page.emulateMedia({ colorScheme: scheme });
  await page.route('**/api/v1/dashboard/stream*', (route) => route.abort());
  const { pullRequests, issues } = p.body(counts);
  await page.route('**/api/v1/dashboard*', (route: Route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify(fullDashboard(pullRequests, issues)),
    }),
  );
  await page.goto(p.path);
  await expect(page.locator(`${p.rows} > .row`)).toHaveCount(counts.length);
}

async function axe(page: Page) {
  const results = await new AxeBuilder({ page })
    .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
    .analyze();
  expect(results.violations).toEqual([]);
}

for (const p of PAGES) {
  for (const width of [1280, 390]) {
    test.describe(`${p.name} labels at ${width}px`, () => {
      test('nine labels make no taller a row than two, and none make it no taller', async ({
        page,
      }) => {
        await open(page, p, [0, 2, 9], width);
        const rows = page.locator(`${p.rows} > .row`);
        const heights = await rows.evaluateAll((els) =>
          els.map((el) => Math.round(el.getBoundingClientRect().height)),
        );
        // A row with labels has its meta line whether it shows two or nine, so the
        // count never adds a line (a sub-pixel apart at most). With none, the
        // line is not there at all, so that row is never the taller one.
        expect(
          Math.abs((heights[1] ?? 0) - (heights[2] ?? 0)),
        ).toBeLessThanOrEqual(1);
        expect(heights[0] ?? 0).toBeLessThanOrEqual(heights[1] ?? 0);
        await expect(rows.nth(0).locator('.label-chip')).toHaveCount(0);
        await expect(rows.nth(1).locator('.label-chip')).toHaveCount(2);
        await expect(rows.nth(1).locator('.label-more')).toHaveCount(0);
        await expect(rows.nth(2).locator('.label-chip')).toHaveCount(2);
        await expect(
          rows.nth(2).getByRole('button', { name: '7 more labels' }),
        ).toHaveText('+7');
      });

      test('the dot carries the colour, the ink is the same, nothing is red-filled', async ({
        page,
      }) => {
        await open(page, p, [2], width);
        const chips = page.locator(`${p.rows} > .row .label-chip`);
        const look = (i: number) =>
          chips.nth(i).evaluate((el) => ({
            dot: getComputedStyle(el, '::before').backgroundColor,
            dotSize: getComputedStyle(el, '::before').width,
            bg: getComputedStyle(el).backgroundColor,
            ink: getComputedStyle(el).color,
          }));
        const [a, b] = [await look(0), await look(1)];
        expect(a.dot).toBe('rgb(215, 58, 74)');
        expect(b.dot).toBe('rgb(0, 117, 202)');
        expect(a.dotSize).toBe('8px');
        expect(a.bg).toBe('rgba(0, 0, 0, 0)');
        expect(a.ink).toBe(b.ink);
        // The scope is muted, the name is the whole label.
        await expect(chips.nth(0).locator('.label-scope')).toHaveText('kind/');
        await expect(
          page.getByRole('button', { name: 'Filter by label: kind/bug' }),
        ).toBeVisible();
      });

      test('+N opens every label, Escape closes it and returns focus', async ({
        page,
      }) => {
        await open(page, p, [9], width);
        const row = page.locator(`${p.rows} > .row`).first();
        const more = row.getByRole('button', { name: '7 more labels' });
        await expect(more).toHaveAttribute('aria-expanded', 'false');
        await more.hover();
        await expect(page.locator('.label-popover')).toHaveCount(0);
        await more.click();
        await expect(more).toHaveAttribute('aria-expanded', 'true');
        const pop = page.locator('.label-popover');
        await expect(pop.getByRole('button')).toHaveCount(9);
        const box = await pop.boundingBox();
        expect((box?.x ?? -1) + (box?.width ?? 0)).toBeLessThanOrEqual(width);
        expect(box?.x ?? -1).toBeGreaterThanOrEqual(0);
        for (const chip of await pop.getByRole('button').all()) {
          const h = (await chip.boundingBox())?.height ?? 0;
          expect(h).toBeGreaterThanOrEqual(width <= 760 ? 44 : 24);
        }
        await axe(page);
        // Dark has its own tokens, so the open popover is checked there too.
        await page.emulateMedia({ colorScheme: 'dark' });
        await axe(page);
        await page.emulateMedia({ colorScheme: 'light' });
        await page.keyboard.press('Escape');
        await expect(pop).toHaveCount(0);
        await expect(more).toBeFocused();
        // Keyboard opens it too, and a press outside closes it.
        await page.keyboard.press('Enter');
        await expect(pop).toBeVisible();
        await page.mouse.click(2, 2);
        await expect(pop).toHaveCount(0);
      });

      test('a label in the popover filters, and its chip is pressed', async ({
        page,
      }) => {
        await open(page, p, [9, 0], width);
        const row = page.locator(`${p.rows} > .row`).first();
        await row.getByRole('button', { name: '7 more labels' }).click();
        await page
          .locator('.label-popover')
          .getByRole('button', { name: 'Filter by label: label-8' })
          .click();
        await expect(page.locator('.label-popover')).toHaveCount(0);
        await expect(page.locator(`${p.rows} > .row`)).toHaveCount(1);
        // The active chip wears the pressed style wherever it is drawn.
        await page
          .locator(`${p.rows} > .row`)
          .first()
          .getByRole('button', { name: '7 more labels' })
          .click();
        await expect(
          page
            .locator('.label-popover')
            .getByRole('button', { name: 'Filter by label: label-8' }),
        ).toHaveAttribute('aria-pressed', 'true');
      });

      test('no horizontal overflow, and the dot keeps its colour in forced colours', async ({
        page,
      }) => {
        await open(page, p, [0, 2, 9], width);
        await page.emulateMedia({ forcedColors: 'active' });
        const overflow = await page.evaluate(
          () =>
            document.documentElement.scrollWidth -
            document.documentElement.clientWidth,
        );
        expect(overflow).toBeLessThanOrEqual(0);
        const dot = page
          .locator(`${p.rows} > .row`)
          .nth(1)
          .locator('.label-chip')
          .first();
        // Only the +N chip has the dashed edge; label chips stay solid.
        await expect(
          page.locator(`${p.rows} > .row`).nth(2).locator('.label-more'),
        ).toHaveCSS('border-top-style', 'dashed');
        await expect(dot).toHaveCSS('border-top-style', 'solid');
        const [bg, edge] = await dot.evaluate((el) => [
          getComputedStyle(el, '::before').backgroundColor,
          getComputedStyle(el).borderTopColor,
        ]);
        // The label's own colour, not Canvas or the text colour.
        expect(bg).toMatch(/^rgb\(\d+, \d+, \d+\)$/);
        expect(bg).not.toBe(edge);
        expect(
          await dot.evaluate(
            (el) => getComputedStyle(el, '::before').forcedColorAdjust,
          ),
        ).toBe('none');
      });

      for (const scheme of ['light', 'dark'] as const) {
        test(`axe is clean, ${scheme}`, async ({ page }) => {
          await open(page, p, [0, 2, 9], width, scheme);
          await axe(page);
        });
      }
    });
  }
}
