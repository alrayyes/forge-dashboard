import AxeBuilder from '@axe-core/playwright';
import { expect, type Page, type Route } from '@playwright/test';
import { dashboardBody } from './dashboard-body-helper';
import { forgeHealth } from './forge-health-helper';
import { countFields, navCountsFor } from './nav-counts-helper';
import { test } from './server-fixture';
import { settle } from './settle-helper';
import { setTheme } from './theme-helper';

// A phone held sideways is 390px (or 375px) tall. The header, status row and
// filter bar used to fill that, so no list row showed on the first screen. At
// a short height the chrome folds up: search and the quick filters share a
// line, and the filter bar scrolls away with the rest.
// https://github.com/alrayyes/forge-dashboard/issues/3406
//
// Pull requests and issues stand for every board: Releases and Bots render the
// same #pr-rows list under the same chrome, and the short-height rules in
// style.css are not keyed to a page (#3499).

const LANDSCAPE = [
  { width: 844, height: 390 },
  { width: 667, height: 375 },
] as const;

const PAGES = [
  { path: '/pull-requests.html', rows: '#pr-rows > .row' },
  { path: '/issues.html', rows: '#issue-rows > .row' },
] as const;

function makePR(number: number, overrides: Record<string, unknown> = {}) {
  return {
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
    updatedAt: new Date(Date.now() - number * 1000).toISOString(),
    mergeStatus: 'mergeable',
    behind: false,
    kind: 'regular',
    ...overrides,
  };
}

// One pull request with auto-merge on and one with it off, so the Auto-merge
// segment is offered and the bar keeps the controls these heights measure
// (#3669 hides a segment with one choice).
const PULLS = [
  makePR(1, { autoMergeEnabled: true }),
  makePR(2, { ci: 'failure', autoMergeEnabled: false }),
  makePR(3, { kind: 'release', title: 'chore(main): release 1.0.0' }),
  makePR(4, { kind: 'release', title: 'chore(main): release 1.1.0' }),
  makePR(5, { kind: 'dependency', title: 'Bump left-pad from 1.0.0 to 1.0.1' }),
  makePR(6, {
    kind: 'dependency',
    title: 'Bump right-pad from 1.0.0 to 1.0.1',
  }),
];

const ISSUES = [1, 2, 3].map((n) => ({
  forge: 'github',
  repo: 'alrayyes/forge-dashboard',
  number: n,
  title: `Issue ${n}`,
  url: `https://example.com/issues/${n}`,
  author: 'ryan',
  labels: [],
  createdAt: new Date().toISOString(),
  updatedAt: new Date(Date.now() - n * 1000).toISOString(),
}));

// A second repository, so the header draws its Group select too.
const inTwoRepos = <T extends { number: number }>(items: T[]) =>
  items.map((item) =>
    item.number === 2 ? { ...item, repo: 'alrayyes/dotfiles' } : item,
  );

async function open(
  page: Page,
  path: string,
  size: { width: number; height: number },
  { twoRepos = false } = {},
) {
  const pulls = twoRepos ? inTwoRepos(PULLS) : PULLS;
  const issues = twoRepos ? inTwoRepos(ISSUES) : ISSUES;
  await page.setViewportSize(size);
  const answer = (route: Route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify(
        dashboardBody({
          generatedAt: new Date().toISOString(),
          forges: [forgeHealth('github')],
          pullRequests: pulls,
          issues,
          openIssueCount: ISSUES.length,
          ...countFields(navCountsFor(PULLS, ISSUES.length)),
          repos: [],
          hiddenDrafts: 0,
        }),
      ),
    });
  await page.route('**/api/v1/dashboard/stream*', (r: Route) => r.abort());
  await page.route('**/api/v1/dashboard*', answer);
  await page.goto(path);
}

async function firstRow(page: Page, rows: string) {
  const row = page.locator(rows).first();
  await expect(row).toBeVisible();
  return row;
}

// The row's title and its status cell, bottom edges relative to the viewport,
// and where the screen's visible part ends: the bottom nav covers the rest.
async function rowBottoms(page: Page, rows: string) {
  const row = await firstRow(page, rows);
  return row.evaluate((el) => {
    const bottom = (node: Element | null) =>
      node ? node.getBoundingClientRect().bottom : Number.POSITIVE_INFINITY;
    const title = el.querySelector('.title');
    const status = el.querySelector('.status-cell > :first-child');
    const nav = document.querySelector('.bottom-nav');
    const covered = nav?.checkVisibility()
      ? nav.getBoundingClientRect().top
      : window.innerHeight;
    return {
      covered,
      row: el.getBoundingClientRect().bottom,
      title: bottom(title),
      status: status ? bottom(status) : bottom(title),
    };
  });
}

for (const size of LANDSCAPE) {
  for (const { path, rows } of PAGES) {
    test.describe(`${path} at ${size.width}x${size.height} (#3406)`, () => {
      test('a list row is on the first screen', async ({ page }) => {
        await open(page, path, size, { twoRepos: true });
        await expect(page.getByLabel('Group rows by')).toBeVisible();
        // Retries until the row is laid out inside the first screen. A row
        // with no height, or a bottom of zero, never passes.
        await expect
          .poll(async () => {
            const b = await rowBottoms(page, rows);
            const inside = (v: number) => v > 0 && v <= b.covered;
            return size.width === 844
              ? inside(b.row)
              : // A stacked row's status sits lower, behind the bottom nav.
                inside(b.title) && b.status > 0 && b.status <= size.height;
          })
          .toBe(true);
      });

      test('nothing scrolls sideways and every filter control is reachable', async ({
        page,
      }) => {
        await open(page, path, size);
        await firstRow(page, rows);
        await expect
          .poll(() =>
            page.evaluate(
              () =>
                document.documentElement.clientWidth > 0 &&
                document.documentElement.scrollWidth -
                  document.documentElement.clientWidth <=
                  0,
            ),
          )
          .toBe(true);

        const search = page.getByRole('combobox', { name: 'Filter by title' });
        await expect(search).toBeVisible();
        if (size.width <= 760 || size.height <= 440) {
          // The rest of the controls live in the Filters sheet.
          const trigger = page.getByRole('button', { name: /^Filters/ });
          await expect(trigger).toBeVisible();
          await trigger.click();
          await expect(page.locator('dialog#filter-sheet')).toBeVisible();
          await page.keyboard.press('Escape');
        }
      });

      test('Refresh stays reachable and 44px on a phone-sized touch target', async ({
        page,
      }) => {
        await open(page, path, size);
        await firstRow(page, rows);
        const tall = size.width <= 760 ? 44 : 24;
        for (const sel of ['#force-refresh-button']) {
          await expect
            .poll(
              async () => {
                const box = await page.locator(sel).boundingBox();
                return box !== null && box.height >= tall;
              },
              { message: sel },
            )
            .toBe(true);
        }
        if (size.width <= 760) {
          await expect
            .poll(async () => {
              const trigger = await page
                .getByRole('button', { name: /^Filters/ })
                .boundingBox();
              return trigger !== null && trigger.height >= 44;
            })
            .toBe(true);
        }
      });

      test(`axe finds nothing in light and dark`, async ({ page }) => {
        for (const scheme of ['light', 'dark'] as const) {
          await test.step(`${scheme}`, async () => {
            await open(page, path, size);

            await setTheme(page, scheme);

            await firstRow(page, rows);

            const results = await new AxeBuilder({ page })
              .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
              .analyze();

            expect(results.violations).toEqual([]);
          });
        }
      });
    });
  }
}

// Portrait phones and desktop windows keep the layout they had: the same
// chrome heights, measured at a few sizes.
// Heights are those of main before #3406. The toolbar row of healthy forges
// is empty and takes no height since #7301. Every pill group is drawn since
// #6171, so the bar is as tall as the pills wrap.
const UNCHANGED = [
  { width: 390, height: 844 },
  { width: 820, height: 1180 },
  { width: 1280, height: 800 },
] as const;

for (const size of UNCHANGED) {
  test(`pull requests at ${size.width}x${size.height} keep their layout (#3406)`, async ({
    page,
  }) => {
    await open(page, '/pull-requests.html', size);
    await firstRow(page, '#pr-rows > .row');
    await page.waitForLoadState('networkidle');
    await settle(page);
    const measure = () =>
      page.evaluate(() => {
        const h = (s: string) =>
          Math.round(
            document.querySelector(s)?.getBoundingClientRect().height ?? -1,
          );
        return {
          header: h('header'),
          toolbar: h('.dashboard-toolbar'),
          filterBar: h('.filter-bar'),
        };
      });
    // The bar's height is a fractional sum of wrapped rows rounded to a pixel,
    // which can land on either side of the integer, so the bar is checked to
    // a pixel and every other height exactly.
    const expected = EXPECTED[`${size.width}x${size.height}`];
    await expect
      .poll(async () => {
        const got = await measure();
        const near = Math.abs(got.filterBar - expected.filterBar) <= 1;
        return { ...got, filterBar: near ? expected.filterBar : got.filterBar };
      })
      .toEqual(expected);
  });
}

const EXPECTED: Record<
  string,
  {
    header: number;
    toolbar: number;
    filterBar: number;
  }
> = {
  '390x844': {
    header: 84,
    toolbar: 0,
    // The result bar adds one 44px line with Filters, the count and the sort
    // (#4288).
    // Sort and Group take a line of their own under the search box (#5896).
    filterBar: 169,
  },
  // The header is one row here, not two: Releases and Bots draw 2 passing
  // without a repeated total (#3489), so the nav pills fit beside the brand.
  '820x1180': {
    // Six pixels taller than 82: every counted button's name sits under its
    // numbers from 761px, where it was from 1280px (#8491).
    header: 88,
    toolbar: 0,
    // One row shorter since the page offers no Show drafts when no draft
    // exists (#3680): the mock holds none. A row taller again, since the
    // pills are 32px, carry a count and wrap sooner (#4611).
    // Two pixels taller again for the result bar's row (#4288).
    // Taller since every pill group is drawn and they wrap (#6171).
    // Shorter by the count and sort row, now in the list header (#5896).
    // A row taller for Clear filters, drawn disabled when nothing is set
    // (#6171).
    // Two pixels taller: Refs and From are pill groups, 32px high (#5870).
    // Taller again: each filter has its own row, so the labels line up in one
    // column (#5870).
    // 39px taller: the title search is the first row, in the label column
    // with the dropdowns' "Narrow to" row after the pill groups (#5870).
    // Eight more: every filter control is one 32px size (#8331), where the
    // title box and the selects were 29 and 30px, over the bar's rows.
    // 41px taller: Sort and Group are on the search row, which at this width
    // wraps them under the box (#5896).
    // Shorter by the result bar: Filters and Clear filters end the search
    // row (#5896).
    // 42px taller: Group is drawn over the mock's one repo (#6171).
    // No Show row: the mock holds GitHub only, whose rows can't be marked
    // as needing you (#8956).
    filterBar: 473,
  },
  '1280x800': {
    // Two pixels taller from 1024px: the nav items are 36px (#6134).
    // Six pixels taller again: each counter group's word sits under its
    // numbers from 1280px (#5869).
    header: 90,
    toolbar: 0,
    // Two pixels taller: the pills are 32px high (#4611).
    // And two pixels for the result bar (#4288).
    // Taller since every pill group is drawn and they wrap (#6171).
    // Shorter by the count and sort row, now in the list header (#5896).
    // A row taller for the From segment (#8048): the last row already holds
    // Auto-merge, the title search, two dropdowns and Refs issue, which leave
    // no room for it at this width, so it wraps to a row of its own.
    // A row taller for Clear filters, drawn disabled when nothing is set
    // (#6171).
    // Two pixels taller: Auto-merge is a pill group now, so its row is 32px
    // high like the others instead of the 30px segment (#5870).
    // Two more: Refs and From are pill groups too (#5870).
    // Taller again: each filter has its own row, so the labels line up in one
    // column (#5870).
    // 39px taller: the title search is the first row, in the label column
    // with the dropdowns' "Narrow to" row after the pill groups (#5870).
    // Eight more: every filter control is one 32px size (#8331), where the
    // title box and the selects were 29 and 30px.
    // Shorter by the result bar: Filters and Clear filters end the search
    // row (#5896).
    // No Show row, as at 820x1180 (#8956).
    filterBar: 351,
  },
};

// The title search leads the filter panel: first in reading order and the
// highest control on screen, from a phone to a desktop (#5870).
for (const size of [
  { width: 390, height: 844 },
  { width: 768, height: 1024 },
  { width: 1280, height: 800 },
] as const) {
  test(`the title search is the first control of the filter bar at ${size.width}px (#5870)`, async ({
    page,
  }) => {
    await open(page, '/pull-requests.html', size);
    await firstRow(page, '#pr-rows > .row');
    const search = page.getByRole('combobox', { name: 'Filter by title' });
    await expect(search).toBeVisible();
    const result = await page.evaluate(() => {
      const box = document.getElementById('title-filter') as HTMLElement;
      const others = [
        ...document.querySelectorAll<HTMLElement>(
          '.filter-bar button, .filter-bar select, .filter-bar input',
        ),
      ].filter(
        (el) =>
          el !== box &&
          !box.parentElement?.contains(el) &&
          el.checkVisibility(),
      );
      const top = box.getBoundingClientRect().top;
      return {
        count: others.length,
        later: others.filter(
          (el) =>
            !(
              box.compareDocumentPosition(el) & Node.DOCUMENT_POSITION_FOLLOWING
            ),
        ).length,
        above: others.filter((el) => el.getBoundingClientRect().top < top)
          .length,
      };
    });
    expect(result.count).toBeGreaterThan(0);
    expect(result).toMatchObject({ later: 0, above: 0 });
  });
}
