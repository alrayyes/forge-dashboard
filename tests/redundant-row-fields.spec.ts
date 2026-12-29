import AxeBuilder from '@axe-core/playwright';
import { expect, type Page, type Route } from '@playwright/test';
import { dashboardBody } from './dashboard-body-helper';
import { forgeHealth } from './forge-health-helper';
import { pickedValues, pickOnly, togglePicks } from './label-filter-helper';
import { routeImage } from './proxied-image';
import { test } from './server-fixture';

// A row leaves out a field the filters have made the same on every row: the
// repo with one repo picked, the author with one author picked. Several or
// none: shown as ever. The forge's mark is never left out (#8382).
// https://github.com/alrayyes/forge-dashboard/issues/5857
//
// Why a browser: the decision is a unit test (row-fields.test.ts). What only a
// page shows is that the board hands it the rows and the picks, and that the
// cells really leave the rows.

const ago = (minutes: number) =>
  new Date(Date.now() - minutes * 60_000).toISOString();

const WHERE = [
  { forge: 'github', repo: 'acme/api', author: 'ann' },
  { forge: 'github', repo: 'acme/web', author: 'bob' },
  { forge: 'forgejo', repo: 'acme/api', author: 'ann' },
];

const pull = (n: number, at: (typeof WHERE)[number]) => ({
  ...at,
  number: n,
  title: `Pull request ${n}`,
  url: `https://example.com/pull/${n}`,
  draft: false,
  ci: 'success',
  checks: { passed: 3, running: 0, waiting: 0, failed: 0 },
  labels: [],
  createdAt: ago(60 + n),
  updatedAt: ago(n),
  mergeStatus: 'mergeable',
  behind: false,
  allowedActions: [{ action: 'close' }],
});

const issue = (n: number, at: (typeof WHERE)[number]) => ({
  ...at,
  number: n,
  title: `Issue ${n}`,
  url: `https://example.com/issues/${n}`,
  labels: [],
  createdAt: ago(60 + n),
  updatedAt: ago(n),
  linkedPullRequests: [],
});

const LOGO = 'https://repository-images.githubusercontent.com/1/logo';
const IMAGE = Buffer.from(
  '<svg xmlns="http://www.w3.org/2000/svg" width="64" height="32"><rect width="64" height="32" fill="#2c7a4b"/></svg>',
);

async function open(
  page: Page,
  path: string,
  forges: string[],
  withLogos = false,
) {
  const rows = WHERE.filter((at) => forges.includes(at.forge));
  if (withLogos)
    for (const forge of ['github', 'forgejo'])
      await routeImage(
        page,
        LOGO,
        (route: Route) =>
          route.fulfill({
            status: 200,
            contentType: 'image/svg+xml',
            body: IMAGE,
          }),
        forge,
      );
  await page.route('**/api/v1/dashboard/stream*', (route) => route.abort());
  await page.route('**/api/v1/dashboard*', (route: Route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify(
        dashboardBody({
          generatedAt: new Date().toISOString(),
          forges: forges.map((f) => forgeHealth(f as 'github' | 'forgejo')),
          pullRequests: rows.map((at, i) => pull(i + 1, at)),
          issues: rows.map((at, i) => issue(i + 1, at)),
          openIssueCount: rows.length,
          repos: withLogos
            ? rows.map((at) => ({
                forge: at.forge,
                fullName: at.repo,
                url: `https://example.com/${at.repo}`,
                logoUrl: LOGO,
                hasWebhook: false,
                canManageWebhooks: false,
                ignored: false,
                ignoredPRs: false,
                ignoredIssues: false,
                autoUpdateBranch: false,
                rebaseBots: false,
                autoUpdateBranchOwn: false,
                rebaseBotsOwn: false,
              }))
            : [],
          hiddenDrafts: 0,
        }),
      ),
    }),
  );
  await page.goto(path);
  await expect(page.locator('.row')).toHaveCount(rows.length);
}

// The forge's mark: its drawing, and the hidden word beside it.
const badges = (page: Page) => page.locator('.row svg.forge-mark');
const names = (page: Page) => page.locator('.row .repo-name');
const authors = (page: Page) => page.locator('.row .author-name');
const forgePill = (page: Page, name: string) =>
  page
    .locator('.quick-pills[data-group="forge"]')
    .getByRole('radio', { name: new RegExp(`^${name}( \\d+)?$`) });

for (const path of ['/pull-requests.html', '/issues.html']) {
  test.describe(path, () => {
    test('one forge reported: the mark is still on every row (#8382)', async ({
      page,
    }) => {
      await open(page, path, ['github']);
      await expect(badges(page)).toHaveCount(2);
      await expect(page.locator('.row .forge-mark-cell').first()).toHaveText(
        'GitHub',
      );
      await expect(names(page)).toHaveCount(2);
    });

    test('several forges: the mark is on every row, and the Forge filter leaves it there', async ({
      page,
    }) => {
      await open(page, path, ['github', 'forgejo']);
      await expect(badges(page)).toHaveCount(3);

      await forgePill(page, 'Forgejo').click();
      await expect(page.locator('.row')).toHaveCount(1);
      await expect(badges(page)).toHaveCount(1);
      // The filter still says which forge it is.
      await expect(forgePill(page, 'Forgejo')).toHaveAttribute(
        'aria-checked',
        'true',
      );

      await page
        .locator('.quick-pills[data-group="forge"]')
        .getByRole('radio', { name: 'All' })
        .click();
      await expect(badges(page)).toHaveCount(3);
    });

    test('one repo picked: no repo name; two or none: every row has it', async ({
      page,
    }) => {
      await open(page, path, ['github', 'forgejo']);
      await expect(names(page)).toHaveCount(3);

      await pickOnly(page, 'repo', 'github:acme/web');
      await expect(page.locator('.row')).toHaveCount(1);
      await expect(names(page)).toHaveCount(0);
      expect(await pickedValues(page, 'repo')).toEqual(['github:acme/web']);

      await togglePicks(page, 'repo', 'github:acme/api');
      await expect(page.locator('.row')).toHaveCount(2);
      await expect(names(page)).toHaveCount(2);

      await pickOnly(page, 'repo', '');
      await expect(names(page)).toHaveCount(3);
    });

    // The logo is the row's mark: only the Pull requests list keeps it once
    // the name is left off (#8230).
    test('one repo picked: the logo stays on a pull request row only', async ({
      page,
    }) => {
      await open(page, path, ['github', 'forgejo'], true);
      const logos = page.locator('.row img.repo-logo');
      await expect(logos).toHaveCount(3);

      await pickOnly(page, 'repo', 'github:acme/web');
      await expect(page.locator('.row')).toHaveCount(1);
      await expect(names(page)).toHaveCount(0);
      await expect(logos).toHaveCount(path === '/pull-requests.html' ? 1 : 0);
    });

    test('one author picked: no author; two or none: every row has it', async ({
      page,
    }) => {
      await open(page, path, ['github', 'forgejo']);
      await expect(authors(page)).toHaveCount(3);

      await pickOnly(page, 'author', 'github:bob');
      await expect(page.locator('.row')).toHaveCount(1);
      await expect(authors(page)).toHaveCount(0);
      expect(await pickedValues(page, 'author')).toEqual(['github:bob']);

      await togglePicks(page, 'author', 'github:ann');
      await expect(page.locator('.row')).toHaveCount(2);
      await expect(authors(page)).toHaveCount(2);

      await pickOnly(page, 'author', '');
      await expect(authors(page)).toHaveCount(3);
    });

    test('grouped by repo: the heading names the repo, so the rows do not', async ({
      page,
    }) => {
      await open(page, path, ['github', 'forgejo']);
      await expect(names(page)).toHaveCount(3);

      await page.selectOption('#shared-group-select', 'repo');
      await expect(page.locator('.group-heading')).toHaveCount(3);
      await expect(names(page)).toHaveCount(0);
      await expect(page.locator('.group-name').first()).toHaveText(/\S/);

      await page.selectOption('#shared-group-select', '');
      await expect(names(page)).toHaveCount(3);
    });
  });
}

// The repo cell keeps its track when the name goes: it still holds the forge's
// mark, so the title and the other columns don't move (#5882, #8382).
const lefts = (page: Page) =>
  page
    .locator('.row')
    .first()
    .evaluate((row) => {
      const title = row.querySelector('.title-cell') as HTMLElement;
      const activity = row.querySelector('.activity') as HTMLElement;
      const box = title.getBoundingClientRect();
      return {
        // From the row's content edge, past its border and padding.
        inset:
          box.left -
          row.getBoundingClientRect().left -
          Number.parseFloat(getComputedStyle(row).paddingLeft),
        width: box.width,
        activity: activity.getBoundingClientRect().left,
      };
    });

for (const path of ['/pull-requests.html', '/issues.html']) {
  for (const width of [800, 1100, 1280]) {
    test(`${path} at ${width}px: a repo column left with only the forge mark keeps the grid`, async ({
      page,
    }) => {
      await page.setViewportSize({ width, height: 800 });
      await open(page, path, ['github', 'forgejo']);
      const before = await lefts(page);
      expect(before.inset).toBeGreaterThanOrEqual(0);

      await pickOnly(page, 'repo', 'github:acme/web');
      await expect(names(page)).toHaveCount(0);
      await expect(badges(page)).toHaveCount(1);
      const picked = await lefts(page);
      // The mark holds the cell, so nothing moves.
      expect(picked.inset).toBeCloseTo(before.inset, 0);
      expect(picked.width).toBeCloseTo(before.width, 0);
      expect(picked.activity).toBeCloseTo(before.activity, 0);

      await pickOnly(page, 'repo', '');
      await expect(names(page)).toHaveCount(3);
      expect(await lefts(page)).toEqual(before);
    });
  }

  test(`${path}: grouped by repo on one forge keeps the mark in the column`, async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1280, height: 800 });
    await open(page, path, ['github']);
    await page.selectOption('#shared-group-select', 'repo');
    await expect(names(page)).toHaveCount(0);
    await expect(badges(page)).toHaveCount(2);
    expect((await lefts(page)).inset).toBeGreaterThan(0);
  });
}

// The Activity track narrows to its dates once no row has an author, and the
// title takes the room (#5882). Several authors, or none picked: as ever.
const widths = (page: Page) =>
  page
    .locator('.row')
    .first()
    .evaluate((row) => ({
      title: (
        row.querySelector('.title-cell') as HTMLElement
      ).getBoundingClientRect().width,
      activity: (
        row.querySelector('.activity') as HTMLElement
      ).getBoundingClientRect().width,
    }));

for (const path of ['/pull-requests.html', '/issues.html']) {
  for (const width of [800, 1200, 1280]) {
    test(`${path} at ${width}px: an emptied author column gives its room to the title`, async ({
      page,
    }) => {
      await page.setViewportSize({ width, height: 800 });
      await open(page, path, ['github', 'forgejo']);
      const before = await widths(page);

      await pickOnly(page, 'author', 'github:bob');
      await expect(authors(page)).toHaveCount(0);
      const picked = await widths(page);
      // Under about 1004px of list the Activity cell is not drawn at all.
      if (width >= 1200) {
        expect(before.activity).toBeCloseTo(138, 0);
        // Wide enough for a date with its year (#9044).
        expect(picked.activity).toBeCloseTo(124, 0);
        expect(picked.title - before.title).toBeCloseTo(14, 0);
      }

      await pickOnly(page, 'author', '');
      await expect(authors(page)).toHaveCount(3);
      expect(await widths(page)).toEqual(before);
    });
  }
}

test('an emptied author column causes no sideways scroll at 768px or on a phone, and axe is clean at 1280px', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await open(page, '/pull-requests.html', ['github', 'forgejo']);
  await pickOnly(page, 'author', 'github:bob');
  await expect(authors(page)).toHaveCount(0);
  const wide = await new AxeBuilder({ page })
    .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'])
    .analyze();
  expect(wide.violations).toEqual([]);
  for (const width of [768, 390]) {
    await page.setViewportSize({ width, height: 844 });
    expect(
      await page.evaluate(
        () =>
          document.documentElement.scrollWidth <=
          document.documentElement.clientWidth,
      ),
    ).toBe(true);
  }
});

test('an emptied repo column causes no sideways scroll on a phone', async ({
  page,
}) => {
  await open(page, '/pull-requests.html', ['github']);
  await page.selectOption('#shared-group-select', 'repo');
  await expect(names(page)).toHaveCount(0);
  // The group control is not on the phone's toolbar, so pick before shrinking.
  await page.setViewportSize({ width: 390, height: 844 });
  expect(
    await page.evaluate(
      () =>
        document.documentElement.scrollWidth <=
        document.documentElement.clientWidth,
    ),
  ).toBe(true);
});

// The board has to say which page it is: the decision itself is a unit test.
test('/bots: rows of one forge keep the mark, on a phone too', async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.route('**/api/v1/dashboard/stream*', (route) => route.abort());
  await page.route('**/api/v1/dashboard*', (route: Route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify(
        dashboardBody({
          generatedAt: new Date().toISOString(),
          forges: [forgeHealth('github'), forgeHealth('forgejo')],
          pullRequests: [{ ...pull(1, WHERE[0]), kind: 'dependency' }],
          issues: [],
          openIssueCount: 0,
          repos: [],
          hiddenDrafts: 0,
        }),
      ),
    }),
  );
  await page.goto('/bots.html');
  await expect(page.locator('.row .forge-mark-cell')).toHaveText('GitHub');
  await expect(badges(page)).toBeInViewport({ ratio: 1 });
});

test('rows with a field left out have no axe violations', async ({ page }) => {
  await open(page, '/pull-requests.html', ['github', 'forgejo']);
  await pickOnly(page, 'repo', 'github:acme/web');
  await expect(names(page)).toHaveCount(0);
  const results = await new AxeBuilder({ page })
    .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'])
    .analyze();
  expect(results.violations).toEqual([]);
});

// The logo stays beside no name: axe finds nothing, in both themes, and the
// page doesn't scroll sideways (#8230).
test('one repo picked: a pull request row with its logo only passes axe at 390, 768 and 1280', async ({
  page,
}) => {
  await open(page, '/pull-requests.html', ['github', 'forgejo'], true);
  await pickOnly(page, 'repo', 'github:acme/web');
  await expect(page.locator('.row img.repo-logo')).toHaveCount(1);
  for (const colorScheme of ['light', 'dark'] as const) {
    await page.emulateMedia({ colorScheme });
    for (const width of [1280, 768, 390]) {
      await page.setViewportSize({ width, height: 844 });
      await expect(page.locator('.row img.repo-logo')).toBeVisible();
      expect(
        await page.evaluate(
          () =>
            document.documentElement.scrollWidth <=
            document.documentElement.clientWidth,
        ),
      ).toBe(true);
      // The rows are what changed. The filter chip above them is scanned by
      // the sweeps of the filter specs.
      const results = await new AxeBuilder({ page })
        .include('#pr-rows')
        .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'])
        .analyze();
      expect(results.violations).toEqual([]);
    }
  }
});
