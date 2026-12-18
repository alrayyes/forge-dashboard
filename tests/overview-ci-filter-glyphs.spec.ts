import AxeBuilder from '@axe-core/playwright';
import { expect, type Page, type Route } from '@playwright/test';
import { dashboardBody } from './dashboard-body-helper';
import { forgeHealth } from './forge-health-helper';
import { test } from './server-fixture';

// The pull request overview's CI filter draws the same glyphs, tones and pressed
// treatment as the Main branches status filter, from the one shared component,
// so one shape means one state on every page (#4246). The glyph, name, colour,
// pressed look and width checks of that pill are in FilterPill.component.ts;
// what stays here is what needs the page: the filtering, the saved pick, axe
// and the phone sheet.
// https://github.com/alrayyes/forge-dashboard/issues/4246
// https://www.w3.org/WAI/WCAG22/Understanding/use-of-color.html

const STATES = [
  { ci: 'failure', label: 'Failing' },
  { ci: 'pending', label: 'Running' },
  { ci: 'pending', label: 'Queued' },
  { ci: 'success', label: 'Passing' },
  { ci: 'cancelled', label: 'Cancelled' },
  { ci: 'none', label: 'No checks' },
] as const;

function pr(number: number, ci: string, extra: Record<string, unknown> = {}) {
  return {
    forge: 'github',
    repo: 'alrayyes/app',
    number,
    title: `Pull request ${number}`,
    url: `https://example.com/pull/${number}`,
    author: 'claude',
    draft: false,
    ci,
    labels: [],
    createdAt: new Date().toISOString(),
    updatedAt: new Date(Date.now() - number * 1000).toISOString(),
    mergeStatus: 'mergeable',
    ...extra,
  };
}

async function open(
  page: Page,
  scheme: 'light' | 'dark' = 'light',
  width = 1280,
  pullRequests: ReturnType<typeof pr>[] = STATES.map(({ ci, label }, i) =>
    pr(i + 1, ci, { queuedOnly: label === 'Queued' }),
  ),
  // The pill to wait for; a fixture with no failing row passes another.
  ready = 'Failing',
) {
  await page.emulateMedia({ colorScheme: scheme });
  await page.setViewportSize({ width, height: 800 });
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
          forges: [forgeHealth('github')],
          pullRequests,
          issues: [],
          openIssueCount: 0,
          repos: [],
          hiddenDrafts: 0,
        }),
      ),
    }),
  );
  await page.goto('/pull-requests.html');
  if (width <= 760) {
    // The phone shows the pills in the Filters sheet.
    await page.getByRole('button', { name: /^Filters/ }).click();
  }
  await expect(visible(page, ready)).toBeVisible();
}

// The bar and the phone sheet each hold a copy of the group; take the one
// that is showing.
const visible = (page: Page, label: string) =>
  page
    .locator('.quick-pills[data-group="ci"], .sheet-pills[data-group="ci"]')
    .getByRole('button', { name: new RegExp(`^${label}( \\d+)?$`) })
    .and(page.locator(':visible'));

for (const scheme of ['light', 'dark'] as const) {
  for (const width of [390, 1280]) {
    test(`the CI filter passes axe, does not overflow and keeps its targets in ${scheme} at ${width}px`, async ({
      page,
    }) => {
      await open(page, scheme, width);
      await visible(page, 'Running').click();
      await expectAxeClean(page);
    });

    test(`the CI filter with Cancelled pressed passes axe and keeps its targets in ${scheme} at ${width}px`, async ({
      page,
    }) => {
      await open(page, scheme, width);
      await visible(page, 'Cancelled').click();
      await expect(visible(page, 'Cancelled')).toHaveAttribute(
        'aria-pressed',
        'true',
      );
      await expectAxeClean(page);
    });
  }
}

for (const scheme of ['light', 'dark'] as const) {
  for (const width of [390, 768, 1280]) {
    test(`the CI filter with Queued pressed passes axe and keeps its targets in ${scheme} at ${width}px`, async ({
      page,
    }) => {
      await open(page, scheme, width);
      await visible(page, 'Queued').click();
      await expect(visible(page, 'Queued')).toHaveAttribute(
        'aria-pressed',
        'true',
      );
      await expectAxeClean(page);
    });
  }
}

async function expectAxeClean(page: Page) {
  const width = page.viewportSize()?.width ?? 1280;
  const results = await new AxeBuilder({ page })
    .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'])
    .analyze();
  expect(results.violations).toEqual([]);

  const layout = await page.evaluate(() => {
    const el = document.documentElement;
    const heights = [...document.querySelectorAll('.ci-filter-pill')]
      .filter((p) => (p as HTMLElement).offsetParent !== null)
      // The drawn pill is 32px; its ::after reaches 7px past each edge, so
      // the target is the drawn height and both reaches (#4611).
      .map((p) => {
        const reach = Math.abs(
          Number.parseFloat(getComputedStyle(p, '::after').top),
        );

        return p.getBoundingClientRect().height + 2 * reach;
      });

    return { scrolls: el.scrollWidth > el.clientWidth, heights };
  });
  expect(layout.scrolls).toBe(false);
  expect(layout.heights.length).toBeGreaterThan(0);
  if (width <= 760) {
    expect(Math.min(...layout.heights)).toBeGreaterThanOrEqual(44);
  }
}

test('a state with no pull request is disabled and keeps its glyph (#6171)', async ({
  page,
}) => {
  await open(page);
  await page.unroute('**/api/v1/dashboard*');
  await page.route('**/api/v1/dashboard*', (route: Route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify(
        dashboardBody({
          generatedAt: new Date().toISOString(),
          forges: [forgeHealth('github')],
          pullRequests: [pr(1, 'success'), pr(2, 'failure')],
          issues: [],
          openIssueCount: 0,
          repos: [],
          hiddenDrafts: 0,
        }),
      ),
    }),
  );
  await page.goto('/pull-requests.html');
  const group = page.locator('.filter-bar .quick-pills[data-group="ci"]');
  await expect(
    group.getByRole('button', { name: /^Failing( \d+)?$/ }),
  ).toBeVisible();
  await expect(group.locator('[data-pill="no-checks"]')).toHaveAttribute(
    'data-no-match',
    'true',
  );
  await expect(group.locator('svg[data-glyph="slash"]')).toBeVisible();
});

test('every CI filter pill ships with aria-pressed, before any script runs', async ({
  page,
}) => {
  // syncQuickPills sets the attribute on load, so a page that is read before
  // its script runs, or whose script fails, is the only place a dropped
  // initial attribute shows. Read the served markup, not the live DOM.
  const response = await page.request.get('/pull-requests.html');
  expect(response.ok()).toBe(true);
  const html = await response.text();
  const pills = html.match(/<button\b[^>]*\bci-filter-pill\b[^>]*>/g) ?? [];
  // Every state, in the bar and again in the phone sheet.
  expect(pills.length).toBe(STATES.length * 2);
  for (const pill of pills) {
    expect(pill).toMatch(/\baria-pressed="false"/);
  }
});

// The Cancelled pill (#4331) keeps exactly the rows that read Cancelled: the
// server's own `ci: cancelled`, the state the row's pill draws.
// https://github.com/alrayyes/forge-dashboard/issues/4331
const MIXED = [
  pr(1, 'cancelled', { title: 'Stopped run one' }),
  pr(2, 'success', { title: 'Green run' }),
  pr(3, 'cancelled', {
    title: 'Stopped run two',
    mergeStatus: 'conflicting',
  }),
  pr(4, 'failure', { title: 'Red run' }),
  pr(5, 'none', { title: 'Unchecked run' }),
  pr(6, 'pending', { title: 'Busy run' }),
];

const rowTitles = (page: Page) =>
  page.locator('#pr-rows > .row').allTextContents();

test('the Cancelled pill is named by its word and shows only cancelled rows', async ({
  page,
}) => {
  await open(page, 'light', 1280, MIXED);
  const pill = visible(page, 'Cancelled');
  await expect(pill).toHaveAttribute('aria-pressed', 'false');
  await pill.click();
  await expect(pill).toHaveAttribute('aria-pressed', 'true');
  await expect(page.locator('#pr-rows > .row')).toHaveCount(2);
  const titles = await rowTitles(page);
  expect(titles.join('|')).toContain('Stopped run one');
  expect(titles.join('|')).toContain('Stopped run two');
  // The chip says what is filtering.
  await expect(page.locator('#active-filters')).toContainText('Cancelled');
});

test('the Cancelled pill combines with a pill of another group', async ({
  page,
}) => {
  await open(page, 'light', 1280, MIXED);
  await visible(page, 'Cancelled').click();
  await page
    .locator('.quick-pills[data-group="merge"]')
    .getByRole('button', { name: /^Conflicting( \d+)?$/ })
    .and(page.locator(':visible'))
    .click();
  await expect(page.locator('#pr-rows > .row')).toHaveCount(1);
  expect((await rowTitles(page)).join('|')).toContain('Stopped run two');
});

test('the Cancelled pick is kept across a reload', async ({ page }) => {
  await open(page, 'light', 1280, MIXED);
  await visible(page, 'Cancelled').click();
  await expect(page.locator('#pr-rows > .row')).toHaveCount(2);
  await page.reload();
  await expect(visible(page, 'Cancelled')).toHaveAttribute(
    'aria-pressed',
    'true',
  );
  await expect(page.locator('#pr-rows > .row')).toHaveCount(2);
});

test('the Cancelled pill works in the phone sheet too', async ({ page }) => {
  await open(page, 'light', 390, MIXED);
  const pill = visible(page, 'Cancelled');
  await pill.click();
  await expect(pill).toHaveAttribute('aria-pressed', 'true');
  await expect(visible(page, 'Cancelled')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.locator('#pr-rows > .row:visible')).toHaveCount(2);
});

test('with nothing cancelled the pill is disabled', async ({ page }) => {
  await open(page, 'light', 1280, [pr(1, 'success'), pr(2, 'failure')]);
  await expect(
    page
      .locator('.filter-bar .quick-pills[data-group="ci"]')
      .locator('[data-pill="cancelled"]'),
  ).toHaveAttribute('data-no-match', 'true');
});

// Queued (server `queuedOnly`) and Running split the pending rows: a row with
// one running and one queued check is the server's false, so it stays Running.
const SPLIT = [
  pr(1, 'pending', { title: 'Waiting for a runner', queuedOnly: true }),
  pr(2, 'pending', { title: 'Mixed run', queuedOnly: false }),
  pr(3, 'pending', { title: 'Plain running', queuedOnly: false }),
  pr(4, 'success', { title: 'Green run' }),
];

test('Queued keeps only the queued-only row and Running leaves it out', async ({
  page,
}) => {
  await open(page, 'light', 1280, SPLIT, 'Queued');
  await expect(visible(page, 'Queued')).toContainText('1');
  await expect(visible(page, 'Running')).toContainText('2');
  await visible(page, 'Queued').click();
  await expect(page.locator('#pr-rows > .row')).toHaveCount(1);
  expect((await rowTitles(page)).join('|')).toContain('Waiting for a runner');
  await expect(page.locator('#active-filters')).toContainText('Queued');
  await page.reload();
  await expect(visible(page, 'Queued')).toHaveAttribute('aria-pressed', 'true');
  await visible(page, 'Running').click();
  await expect(page.locator('#pr-rows > .row')).toHaveCount(2);
  expect((await rowTitles(page)).join('|')).not.toContain(
    'Waiting for a runner',
  );
});
