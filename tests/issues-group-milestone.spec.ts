import AxeBuilder from '@axe-core/playwright';
import { expect, type Page } from '@playwright/test';
import { fullDashboard } from './server-fields-helper';
import { test } from './server-fixture';

// Group by milestone on the Issues page. How rows are grouped, summed and
// ordered, and what a heading says, are unit and component tests; this checks
// the page around them: the order on screen, the saved pick next to the Pull
// requests page's own, Clear filters, and the headings at three widths and in
// both themes.

const LONG = `Release ${'unbroken-'.repeat(12)}name`;

function issue(
  number: number,
  repo: string,
  milestone: { title: string; dueOn: string | null } | null,
) {
  return {
    forge: 'github',
    repo,
    number,
    title: `Issue ${number}`,
    url: `https://github.com/${repo}/issues/${number}`,
    author: 'claude',
    milestone: milestone && {
      ...milestone,
      number,
      state: 'open',
      openCount: 1,
      closedCount: 1,
      complete: true,
      url: `https://github.com/${repo}/milestone/${number}`,
    },
    createdAt: new Date().toISOString(),
    updatedAt: new Date(Date.now() - (100 - number) * 1000).toISOString(),
  };
}

const ISSUES = [
  issue(1, 'alrayyes/app', null),
  issue(2, 'alrayyes/app', { title: 'Someday', dueOn: null }),
  issue(3, 'alrayyes/app', { title: LONG, dueOn: '2999-01-01' }),
  issue(4, 'alrayyes/app', { title: 'Late', dueOn: '2000-01-01' }),
  issue(5, 'alrayyes/web', { title: 'late', dueOn: '2000-02-01' }),
];

async function open(page: Page) {
  await page.route('**/api/v1/dashboard/stream*', (route) => route.abort());
  await page.route('**/api/v1/dashboard*', (route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify(fullDashboard([], ISSUES)),
    }),
  );
  await page.goto('/issues.html');
}

const groupBy = (page: Page) => page.locator('#shared-group-select');
const names = (page: Page) => page.locator('.milestone-name, h3.group-heading');

test('the groups run overdue, dated, undated, then No milestone', async ({
  page,
}) => {
  await open(page);
  await groupBy(page).selectOption('milestone');
  await expect(names(page)).toHaveText([
    /^late\s*$/i,
    LONG,
    'Someday',
    'No milestone',
  ]);
  await expect(
    page.getByRole('meter', { name: /^Progress of late$/i }),
  ).toHaveAttribute('aria-valuetext', '2 of 4 closed');
});

test('each page keeps its own grouping, and Clear filters drops both', async ({
  page,
}) => {
  await open(page);
  await groupBy(page).selectOption('milestone');
  await page.reload();
  await expect(groupBy(page)).toHaveValue('milestone');
  await expect(page.locator('.milestone-heading').first()).toBeVisible();

  await page.goto('/pull-requests.html');
  await expect(groupBy(page)).toHaveValue('');
  await expect(
    groupBy(page).locator('option[value="milestone"]'),
  ).toBeDisabled();

  await page.goto('/issues.html');
  await expect(groupBy(page)).toHaveValue('milestone');
  await page.getByRole('button', { name: 'Clear filters' }).first().click();
  await expect(groupBy(page)).toHaveValue('');
  await expect(page.locator('.milestone-heading')).toHaveCount(0);
});

for (const scheme of ['light', 'dark'] as const) {
  for (const width of [390, 768, 1280]) {
    test(`axe is clean and nothing overflows at ${width}px, ${scheme}`, async ({
      page,
    }) => {
      await page.emulateMedia({ colorScheme: scheme });
      await page.setViewportSize({ width: 1280, height: 900 });
      await open(page);
      await groupBy(page).selectOption('milestone');
      await page.setViewportSize({ width, height: 900 });
      await expect(page.getByRole('meter').first()).toBeVisible();
      await expect
        .poll(() =>
          page.evaluate(
            () =>
              document.documentElement.scrollWidth -
              document.documentElement.clientWidth,
          ),
        )
        .toBe(0);
      const results = await new AxeBuilder({ page }).analyze();
      expect(results.violations).toEqual([]);
    });
  }
}
