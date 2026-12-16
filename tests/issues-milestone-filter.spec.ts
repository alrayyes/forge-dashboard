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

async function open(
  page: Page,
  path = '/issues.html',
  issues: ReturnType<typeof issue>[] = ISSUES,
) {
  await page.route('**/api/v1/dashboard/stream*', (route) => route.abort());
  await page.route('**/api/v1/dashboard*', (route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify(fullDashboard([], issues)),
    }),
  );
  await page.goto(path);
}

const button = (page: Page) =>
  page.locator('#shared-milestone-filter-button').first();
const row = (page: Page, n: number) =>
  page.getByRole('button', { name: `#${n} Issue ${n}`, exact: true });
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
    'v2.02/4, 2 of 4 closed2 repos',
    'v3.01/2, 1 of 2 closedalrayyes/app',
  ]);
  await page.getByRole('checkbox', { name: /^v2\.0/ }).check();
  await expect(button(page)).toHaveText('v2.0');
  await expect(row(page, 1)).toBeVisible();
  await expect(row(page, 2)).toBeVisible();
  await expect(row(page, 3)).toHaveCount(0);
  await expect(row(page, 4)).toHaveCount(0);
});

test('the pick is saved, and the Pull requests page does not draw the control', async ({
  page,
}) => {
  await open(page);
  await button(page).click();
  await page.getByRole('checkbox', { name: /^No milestone/ }).check();
  await expect(row(page, 4)).toBeVisible();
  await expect(row(page, 1)).toHaveCount(0);
  await page.reload();
  await expect(button(page)).toHaveText('No milestone');
  await expect(row(page, 1)).toHaveCount(0);
  await page.goto('/pull-requests.html');
  await expect(page.locator('#shared-milestone-filter')).toBeHidden();
});

const LONG =
  'Greenhouse sensors and frost warnings for the whole plot, every bed';

test('the option is named with its progress, and the keyboard ticks it', async ({
  page,
}) => {
  await open(page);
  await button(page).click();
  const box = page.getByRole('checkbox', { name: /^v3\.0/ });
  await expect(box).toHaveAccessibleName('v3.0 , 1 of 2 closed alrayyes/app');
  await box.focus();
  await page.keyboard.press('Space');
  await expect(box).toBeChecked();
  await expect(button(page)).toHaveText('v3.0');
  await expect(row(page, 3)).toBeVisible();
  await expect(row(page, 1)).toHaveCount(0);
  // The pill is a picture of the progress: nothing in it is a stop or a name.
  const pill = page.locator('#shared-milestone-filter-panel .milestone-pill');
  await expect(pill.first().locator('button, a, [tabindex]')).toHaveCount(0);
  await expect(page.locator('.milestone-count').first()).toHaveAttribute(
    'aria-hidden',
    'true',
  );
});

test('a long name wraps inside the option and the panel does not scroll sideways', async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 800 });
  await open(page, '/issues.html', [
    ...ISSUES,
    issue(5, 'alrayyes/app', { title: LONG, number: 9 }),
  ]);
  await page.getByRole('button', { name: /^Filters/ }).click();
  await page.locator('#shared-milestone-filter-button').last().click();
  const options = page
    .locator('#shared-milestone-filter-panel .label-filter-options')
    .last();
  await expect(options).toBeVisible();
  const name = options.locator('.milestone-chip-name', { hasText: LONG });
  const box = await name.boundingBox();
  const single = await options
    .locator('.milestone-chip-name', { hasText: 'v3.0' })
    .boundingBox();
  expect(box?.height ?? 0).toBeGreaterThan((single?.height ?? 0) * 1.5);
  const overflow = await options.evaluate(
    (el) => el.scrollWidth - el.clientWidth,
  );
  expect(overflow).toBeLessThanOrEqual(0);
});

test('forced colors keep the count, so the progress is not only a fill', async ({
  page,
}) => {
  await page.emulateMedia({ forcedColors: 'active' });
  await open(page);
  await button(page).click();
  const counts = page.locator(
    '#shared-milestone-filter-panel .milestone-count',
  );
  await expect(counts).toHaveText(['2/4', '1/2']);
  await expect(counts.first()).toBeVisible();
  const results = await new AxeBuilder({ page }).analyze();
  expect(results.violations).toEqual([]);
});

for (const scheme of ['light', 'dark'] as const) {
  for (const width of [1280, 768]) {
    test(`axe is clean in the bar at ${width}px, ${scheme}`, async ({
      page,
    }) => {
      await page.emulateMedia({ colorScheme: scheme });
      await page.setViewportSize({ width, height: 900 });
      await open(page);
      await button(page).click();
      await expect(options(page)).toBeVisible();
      const results = await new AxeBuilder({ page }).analyze();
      expect(results.violations).toEqual([]);
    });
  }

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
