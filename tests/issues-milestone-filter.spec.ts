import AxeBuilder from '@axe-core/playwright';
import { expect, type Page } from '@playwright/test';
import { fullDashboard } from './server-fields-helper';
import { test } from './server-fixture';

// The Milestone filter on the Issues page. The rules for what it matches and
// offers are unit tests; this checks the control the page draws from them: one
// choice for a name in two repos, the saved pick, that it is the Issues page's
// alone, and that it passes axe in the bar and in the phone's Filters sheet.

function issue(
  number: number,
  repo: string,
  milestone: { title: string; number: number } | null,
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
      state: 'open',
      dueOn: null,
      openCount: 1,
      closedCount: 1,
      complete: true,
      url: `https://github.com/${repo}/milestone/${milestone.number}`,
    },
    createdAt: new Date().toISOString(),
    updatedAt: new Date(Date.now() - (100 - number) * 1000).toISOString(),
  };
}

const ISSUES = [
  issue(1, 'alrayyes/app', { title: 'v2.0', number: 1 }),
  issue(2, 'alrayyes/web', { title: 'V2.0', number: 4 }),
  issue(3, 'alrayyes/app', { title: 'v3.0', number: 2 }),
  issue(4, 'alrayyes/app', null),
];

async function open(page: Page, path = '/issues.html') {
  await page.route('**/api/v1/dashboard/stream*', (route) => route.abort());
  await page.route('**/api/v1/dashboard*', (route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify(fullDashboard([], ISSUES)),
    }),
  );
  await page.goto(path);
}

const button = (page: Page) =>
  page.locator('#shared-milestone-filter-button').first();
const options = (page: Page) =>
  page.locator('#shared-milestone-filter-panel .label-filter-option').first();

test('one name in two repos is one choice, and ticking it lists both', async ({
  page,
}) => {
  await open(page);
  await expect(button(page)).toHaveText('All milestones');
  await button(page).click();
  const rows = page.locator(
    '#shared-milestone-filter-panel .label-filter-option',
  );
  await expect(rows).toHaveText([
    'No milestone1',
    'v2.02 repos, 2/4 closed',
    'v3.0alrayyes/app, 1/2 closed',
  ]);
  await page.getByRole('checkbox', { name: /^v2\.0/ }).check();
  await expect(button(page)).toHaveText('v2.0');
  await expect(page.getByText('Issue 1', { exact: true })).toBeVisible();
  await expect(page.getByText('Issue 2', { exact: true })).toBeVisible();
  await expect(page.getByText('Issue 3', { exact: true })).toHaveCount(0);
  await expect(page.getByText('Issue 4', { exact: true })).toHaveCount(0);
});

test('the pick is saved, and the Pull requests page does not draw the control', async ({
  page,
}) => {
  await open(page);
  await button(page).click();
  await page.getByRole('checkbox', { name: /^No milestone/ }).check();
  await expect(page.getByText('Issue 4', { exact: true })).toBeVisible();
  await expect(page.getByText('Issue 1', { exact: true })).toHaveCount(0);
  await page.reload();
  await expect(button(page)).toHaveText('No milestone');
  await expect(page.getByText('Issue 1', { exact: true })).toHaveCount(0);
  await page.goto('/pull-requests.html');
  await expect(page.locator('#shared-milestone-filter')).toBeHidden();
});

for (const scheme of ['light', 'dark'] as const) {
  test(`axe is clean in the bar at 1280px, ${scheme}`, async ({ page }) => {
    await page.emulateMedia({ colorScheme: scheme });
    await page.setViewportSize({ width: 1280, height: 900 });
    await open(page);
    await button(page).click();
    await expect(options(page)).toBeVisible();
    const results = await new AxeBuilder({ page }).analyze();
    expect(results.violations).toEqual([]);
  });

  test(`axe is clean in the Filters sheet at 390px, ${scheme}`, async ({
    page,
  }) => {
    await page.emulateMedia({ colorScheme: scheme });
    await page.setViewportSize({ width: 390, height: 800 });
    await open(page);
    await page.getByRole('button', { name: /^Filters/ }).click();
    await page.locator('#shared-milestone-filter-button').last().click();
    await expect(
      page
        .locator('#shared-milestone-filter-panel .label-filter-option')
        .last(),
    ).toBeVisible();
    const results = await new AxeBuilder({ page }).analyze();
    expect(results.violations).toEqual([]);
  });
}
