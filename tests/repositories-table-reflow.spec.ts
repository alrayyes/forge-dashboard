import AxeBuilder from '@axe-core/playwright';
import { expect, type Page, type Route } from '@playwright/test';
import { dashboardBody } from './dashboard-body-helper';
import { test } from './server-fixture';

// Settings, Repositories with the app header, footer and, at 320px, mobile
// bottom nav around it: the whole
// page never scrolls sideways and is axe clean, at 768px (the #4886 case) and
// 320px with 175% text and five forges. The page without that chrome is checked
// at every width and text size in web/src/routes/(app)/settings/settings-page.component.ts.
// https://github.com/alrayyes/forge-dashboard/issues/4886

const repo = (forge: string, name: string) => ({
  forge,
  fullName: `alrayyes/${name}`,
  hasWebhook: true,
  canManageWebhooks: true,
  ignored: false,
  ignoredPRs: false,
  ignoredIssues: false,
  autoUpdateBranch: false,
  rebaseBots: false,
  autoUpdateBranchOwn: false,
  rebaseBotsOwn: false,
});

async function open(page: Page, width: number, scheme: 'light' | 'dark') {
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
          repos: [
            repo('github', 'app'),
            repo('forgejo', 'wiki'),
            repo('gitlab', 'tools'),
            repo('gitea', 'docs'),
            repo('gogs', 'site'),
          ],
        }),
      ),
    }),
  );
  await page.goto('/settings.html#repositories');
  await page.locator('#repositories-rows tr').first().waitFor();
}

for (const scheme of ['light', 'dark'] as const) {
  for (const width of [320, 768]) {
    test(`${width}px, 175% text, ${scheme}: the page does not scroll sideways, axe clean`, async ({
      page,
    }) => {
      await open(page, width, scheme);
      await page.addStyleTag({
        content: 'html { font-size: 175% !important; }',
      });
      await expect(page.locator('footer')).toBeVisible();
      // The mobile bottom nav is fixed, so what overflows it never widens the
      // page: read the nav itself.
      if (width === 320) {
        const nav = page.locator('.bottom-nav');
        await expect(nav).toBeVisible();
        expect(
          await nav.evaluate((el) => el.scrollWidth - el.clientWidth),
        ).toBeLessThanOrEqual(0);
      }
      const widths = await page.evaluate(() => ({
        scroll: document.documentElement.scrollWidth,
        client: document.documentElement.clientWidth,
      }));
      expect(widths.scroll).toBeLessThanOrEqual(widths.client);
      const results = await new AxeBuilder({ page })
        .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
        .analyze();
      expect(results.violations).toEqual([]);
    });
  }
}
