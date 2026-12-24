import AxeBuilder from '@axe-core/playwright';
import { expect, type Page, type Route } from '@playwright/test';
import { dashboardBody } from './dashboard-body-helper';
import { test } from './server-fixture';

// The Repositories filter box has one Setting group (All, Default, Own): does a
// repo follow the default for all repos, or keep a setting of its own. It ANDs
// with the other filters, and a row toggled out of the filter stays put.
// https://github.com/alrayyes/forge-dashboard/issues/8508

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
) {
  await page.setViewportSize({ width, height: 800 });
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
  await page.goto('/settings.html#repositories');
  await page.locator('#repositories-rows tr').first().waitFor();
}

async function axe(page: Page) {
  const results = await new AxeBuilder({ page })
    .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
    .analyze();
  expect(results.violations).toEqual([]);
}

for (const scheme of ['light', 'dark'] as const) {
  for (const width of [390, 1280]) {
    test.describe(`${width}px, ${scheme}`, () => {
      const four = () => [
        repo('a', { autoUpdateBranch: true, autoUpdateBranchOwn: true }),
        repo('b', { rebaseBotsOwn: true }),
        repo('c'),
        repo('d'),
      ];
      const pill = (page: Page, name: string) =>
        page
          .getByRole('radiogroup', { name: 'Setting' })
          .getByRole('radio', { name });

      test('the Setting filter narrows the list, and Clear filters resets it', async ({
        page,
      }) => {
        await open(page, width, scheme, four());
        const rows = page.locator('#repositories-rows tr');
        const count = page.locator('#repositories-count');
        await expect(count).toHaveText('Showing all 4 repos');
        await expect(pill(page, 'All')).toHaveAttribute('aria-checked', 'true');

        await pill(page, 'Own').click();
        await expect(rows).toHaveText([/owner\/a/, /owner\/b/]);
        await expect(count).toHaveText('Showing 2 of 4 repos');
        await axe(page);

        await pill(page, 'Default').click();
        await expect(rows).toHaveText([/owner\/c/, /owner\/d/]);

        await page.getByRole('searchbox').fill('zzz');
        await expect(page.locator('#repositories-no-results')).toBeVisible();
        await page.getByRole('button', { name: 'Clear filters' }).click();
        await expect(rows).toHaveCount(4);
        await expect(pill(page, 'All')).toHaveAttribute('aria-checked', 'true');
        await axe(page);
      });

      test('the filter works by keyboard', async ({ page }) => {
        await open(page, width, scheme, four());
        const own = pill(page, 'Own');
        await own.focus();
        await page.keyboard.press('Enter');
        await expect(own).toHaveAttribute('aria-checked', 'true');
        await expect(page.locator('#repositories-rows tr')).toHaveCount(2);
      });

      test('a row toggled out of the filter stays until the filter changes', async ({
        page,
      }) => {
        await open(page, width, scheme, four());
        await page.route(
          '**/api/v1/repos/auto-update-branch/disable',
          (route) => route.fulfill({ status: 204 }),
        );
        const rows = page.locator('#repositories-rows tr');
        await pill(page, 'Own').click();
        await expect(rows).toHaveCount(2);

        const toggle = page.getByRole('button', {
          name: 'Auto-update on owner/a',
        });
        await toggle.click();
        await expect(toggle).toHaveAttribute('aria-pressed', 'false');
        // It no longer matches, and has not moved or vanished.
        await expect(rows).toHaveText([/owner\/a/, /owner\/b/]);

        await pill(page, 'Own').click();
        await expect(rows).toHaveText([/owner\/b/]);
      });
    });
  }
}
