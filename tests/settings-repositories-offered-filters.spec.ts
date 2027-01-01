import AxeBuilder from '@axe-core/playwright';
import { expect, type Locator, type Page, type Route } from '@playwright/test';
import { dashboardBody } from './dashboard-body-helper';
import { test } from './server-fixture';

// The Repositories filter box draws only what can change the list, the way the
// other pages' filter bars do. Which choices those are is unit tested in
// web/src/lib/features/settings/repositories.test.ts, and what the section does with a toggle
// (the groups it draws, where focus lands, what stays put through a write, axe
// in both themes at both widths) is web/src/lib/features/settings/RepositoriesSection.component.ts.
// What stays here needs the live Settings page: its own height and scroll.
// https://github.com/alrayyes/forge-dashboard/issues/5065

const repo = (name: string, extra: Record<string, unknown> = {}) => ({
  forge: 'github',
  fullName: `owner/${name}`,
  url: `https://example.test/owner/${name}`,
  hasWebhook: true,
  canManageWebhooks: true,
  ignored: false,
  ignoredPRs: false,
  ignoredIssues: false,
  autoUpdateBranch: false,
  rebaseBots: false,
  autoUpdateBranchOwn: false,
  rebaseBotsOwn: false,
  ...extra,
});

async function open(
  page: Page,
  width: number,
  scheme: 'light' | 'dark',
  repos: Record<string, unknown>[],
  height = 800,
) {
  await page.setViewportSize({ width, height });
  await page.emulateMedia({ colorScheme: scheme });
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
          forges: [],
          pullRequests: [],
          issues: [],
          repos,
        }),
      ),
    }),
  );
  await page.route('**/api/v1/repos/**', (route: Route) =>
    route.fulfill({ status: 204 }),
  );
  await page.goto('/settings.html#repositories');
  await page.locator('#repositories-count').waitFor();
}

async function axe(page: Page) {
  const results = await new AxeBuilder({ page })
    .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
    .analyze();
  expect(results.violations).toEqual([]);
}

const group = (page: Page, name: string) =>
  page.getByRole('radiogroup', { name, exact: true });
const pill = (page: Page, groupName: string, name: string) =>
  group(page, groupName).getByRole('radio', {
    // With the count that follows the words, where the pill has one.
    name: new RegExp(`^${name}( \\d+)?$`),
  });

// A control's distance from the top of the viewport.
const top = async (control: Locator) =>
  (await control.boundingBox())?.y ?? Number.NaN;
// A scroll lands on whole pixels, so a pixel either way is not a jump.
async function expectUnmoved(control: Locator, before: number) {
  expect(Math.abs((await top(control)) - before)).toBeLessThanOrEqual(1);
}

const four = (extra: Record<string, unknown> = {}) => [
  repo('a', extra),
  repo('b'),
  repo('c'),
  repo('d'),
];

// A window taller than the page has no scroll at all, and unused height under
// the content that the room has to cover before anything can scroll.
test.describe('1280x1440, light', () => {
  test('the control stays put when a group appears and is undone', async ({
    page,
  }) => {
    await open(page, 1280, 'light', four(), 1440);
    const toggle = page.getByRole('button', { name: 'Rebase bots on owner/b' });
    const before = await top(toggle);

    for (const count of [1, 0]) {
      await toggle.click();
      await expect(group(page, 'Setting')).toHaveCount(count);
      await expectUnmoved(toggle, before);
    }
    // Back where it started, so no blank room is left over.
    await expect(page.getByTestId('held-room')).toHaveCount(0);
  });
});

for (const width of [390, 1280]) {
  test.describe(`${width}px, light`, () => {
    test('groups follow a toggled row, which stays put', async ({ page }) => {
      await open(page, width, 'light', [repo('a'), repo('b')]);
      const rows = page.locator('#repositories-rows tr');
      const toggle = page.getByRole('button', {
        name: 'Auto-update on owner/a',
      });

      await toggle.click();
      await expect(pill(page, 'Setting', 'Default')).toBeVisible();
      await expect(pill(page, 'Setting', 'Own')).toBeVisible();
      await axe(page);

      await toggle.click();
      await expect(group(page, 'Setting')).toHaveCount(0);
      await expect(rows).toHaveText([/owner\/a/, /owner\/b/]);
    });
  });
}

// A phone has to scroll to reach the first card, so the hold is the page's own.
test.describe('390px, light', () => {
  test('the toggled control stays where it is as a group comes and goes', async ({
    page,
  }) => {
    await open(page, 390, 'light', four());
    const toggle = page.getByRole('button', { name: 'Rebase bots on owner/b' });
    await toggle.scrollIntoViewIfNeeded();
    const before = await top(toggle);

    await toggle.click();
    await expect(group(page, 'Setting')).toBeVisible();
    await expectUnmoved(toggle, before);

    await toggle.click();
    await expect(group(page, 'Setting')).toHaveCount(0);
    await expectUnmoved(toggle, before);
  });
});
