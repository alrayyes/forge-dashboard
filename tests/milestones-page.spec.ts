import AxeBuilder from '@axe-core/playwright';
import { expect, type Page, type Route } from '@playwright/test';
import { fullDashboard } from './server-fields-helper';
import { test } from './server-fixture';

// The Milestones page (#8259): every milestone of every tracked repository,
// open ones first by due date, with the left edge saying what needs a look.
// https://github.com/alrayyes/forge-dashboard/issues/8259

const AXE_TAGS = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'];

const day = (offset: number) => {
  const d = new Date();
  d.setUTCDate(d.getUTCDate() + offset);
  return d.toISOString().slice(0, 10);
};

const milestone = (over: Record<string, unknown>) => ({
  forge: 'github',
  repo: 'acme/widgets',
  number: 1,
  title: 'v2.1 release',
  description: 'Ship the widgets.',
  state: 'open',
  dueOn: null,
  openCount: 3,
  closedCount: 4,
  url: 'https://github.com/acme/widgets/milestone/1',
  updatedAt: '2026-12-10T10:00:00Z',
  ...over,
});

const MILESTONES = [
  milestone({ number: 1, title: 'Overdue one', dueOn: day(-8) }),
  milestone({ number: 2, title: 'Due soon', dueOn: day(3) }),
  milestone({
    number: 3,
    title: 'Done and dusted',
    openCount: 0,
    closedCount: 5,
    description: '',
  }),
  milestone({
    number: 4,
    title: 'Shipped long ago',
    state: 'closed',
    openCount: 0,
    closedCount: 9,
    dueOn: day(-60),
  }),
];

// The server filters, sorts, pages and counts (internal/api/milestones_list.go),
// so each reply here is a canned one for what these journeys ask.
const OPEN = MILESTONES.slice(0, 3);

function replyTo(query: URLSearchParams) {
  if (query.get('q')) return [];
  if (query.get('due') === 'overdue') return OPEN.slice(0, 1);
  return OPEN;
}

async function serve(page: Page) {
  await page.route('**/api/v1/milestones*', (route: Route) => {
    const rows = replyTo(new URL(route.request().url()).searchParams);
    return route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        milestones: rows,
        forges: [{ forge: 'github', readable: true }],
        filling: false,
        total: rows.length,
        all: MILESTONES.length,
        page: 1,
        perPage: 25,
        counts: {
          state: { open: 3, closed: 1, all: 4 },
          due: { any: 3, overdue: 1, soon: 1, none: 1 },
          forge: { all: 3, github: 3 },
        },
      }),
    });
  });
  await page.route('**/api/v1/dashboard', (route: Route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify(fullDashboard([])),
    }),
  );
}

const rows = (page: Page) => page.locator('.mile-row');

test.describe('Milestones page', () => {
  test('lists the open milestones by due date, 25 to a page', async ({
    page,
  }) => {
    await serve(page);
    await page.goto('/milestones.html');
    await expect(
      page.getByRole('heading', { name: 'Milestones' }),
    ).toBeVisible();
    await expect(rows(page)).toHaveCount(3);
    await expect(rows(page).first()).toContainText('Overdue one');
    await expect(rows(page).last()).toContainText('Done and dusted');
  });

  test('a milestone with nothing left open says so', async ({ page }) => {
    await serve(page);
    await page.goto('/milestones.html');
    const done = rows(page).filter({ hasText: 'Done and dusted' });
    await expect(done).toContainText('All 5 closed');
    await expect(done).toHaveAttribute('data-edge', 'done');
  });

  test('Overdue shows only open milestones past their due date, with an amber edge', async ({
    page,
  }) => {
    await serve(page);
    await page.goto('/milestones.html');
    await page
      .getByRole('radiogroup', { name: 'Due' })
      .getByRole('radio', { name: /^Overdue/ })
      .click();
    await expect(rows(page)).toHaveCount(1);
    await expect(rows(page)).toContainText('Overdue one');
    await expect(rows(page)).toHaveAttribute('data-edge', 'overdue');
  });

  test('the milestone title opens the milestone dialog', async ({ page }) => {
    await serve(page);
    await page.goto('/milestones.html');
    await page
      .getByRole('button', { name: 'Overdue one', exact: true })
      .click();
    await expect(page.getByRole('dialog')).toBeVisible();
  });

  test('a search with no match says so and Clear filters brings the list back', async ({
    page,
  }) => {
    await serve(page);
    await page.goto('/milestones.html');
    await page.getByLabel('Search milestones').fill('roadmap');
    await expect(
      page.getByText('No open milestone matches “roadmap”.').first(),
    ).toBeVisible();
    await page.getByRole('button', { name: 'Clear filters' }).first().click();
    await expect(rows(page)).toHaveCount(3);
  });

  test('the header and the phone menu link to it', async ({ page }) => {
    await serve(page);
    await page.goto('/milestones.html');
    await expect(
      page.locator('.app-nav a[href="/milestones.html"]'),
    ).toHaveAttribute('aria-current', 'page');
  });

  for (const scheme of ['light', 'dark'] as const) {
    for (const width of [1280, 768, 390, 320]) {
      test(`axe finds nothing and nothing scrolls sideways at ${width}px, ${scheme}`, async ({
        page,
      }) => {
        await page.emulateMedia({ colorScheme: scheme });
        await page.setViewportSize({ width, height: 900 });
        await serve(page);
        await page.goto('/milestones.html');
        await expect(rows(page)).toHaveCount(3);
        const found = await new AxeBuilder({ page })
          .withTags(AXE_TAGS)
          .analyze();
        expect(found.violations).toEqual([]);
        const wide = await page.evaluate(
          () =>
            document.documentElement.scrollWidth >
            document.documentElement.clientWidth,
        );
        expect(wide).toBe(false);
      });
    }
  }

  test('at 390px the controls are 44px tall', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await serve(page);
    await page.goto('/milestones.html');
    await expect(rows(page)).toHaveCount(3);
    const small = await page.evaluate(() =>
      [
        ...document.querySelectorAll(
          '.milestones button, .milestones select, .milestones input, .mile-row a',
        ),
      ]
        .filter((el) => (el as HTMLElement).offsetParent !== null)
        .map((el) => ({
          what: `${el.tagName}.${el.className}`,
          h: Math.round(el.getBoundingClientRect().height),
        }))
        .filter((c) => c.h < 44),
    );
    expect(small).toEqual([]);
  });
});
