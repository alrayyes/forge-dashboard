import AxeBuilder from '@axe-core/playwright';
import { expect } from '@playwright/test';
import { linkedSetupFacts } from './fixtures';
import { test } from './server-fixture';

// The opt-in to sign in with a connected account. What the toggle does with
// each answer is web/src/lib/features/connections/; here it is that the real
// page shows it, sends it, and holds up at each width.

test.afterEach(async ({ page }) => {
  await page.unrouteAll({ behavior: 'wait' });
});

for (const [width, scheme] of [
  [390, 'light'],
  [768, 'dark'],
  [1280, 'light'],
] as const) {
  test(`allowing sign-in with a connected account, ${width}px ${scheme}`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height: 900 });
    await page.emulateMedia({ colorScheme: scheme });
    // The test server has no connection, so one is laid over its answers.
    await page.route(
      (url) => url.pathname === '/api/v1/setup',
      (route) => route.fulfill({ json: linkedSetupFacts }),
    );
    await page.route(
      (url) => url.pathname === '/api/v1/settings',
      async (route) => {
        if (route.request().method() !== 'GET') return route.continue();
        const response = await route.fetch();
        await route.fulfill({
          json: {
            ...(await response.json()),
            githubOAuthConfigured: true,
            githubOAuthConnected: true,
            githubLogin: 'octo-demo',
          },
        });
      },
    );
    const sent: unknown[] = [];
    await page.route(
      (url) => url.pathname === '/api/v1/connections/github/sign-in',
      (route) => {
        sent.push(route.request().postDataJSON());
        return route.fulfill({ status: 204 });
      },
    );
    await page.goto('/settings.html#connections');

    const box = page.getByRole('checkbox', {
      name: 'Allow signing in to the dashboard with this GitHub account',
    });
    await expect(box).not.toBeChecked();
    await box.press('Space');

    await expect(box).toBeChecked();
    await expect(box).toBeFocused();
    await expect(
      page.getByRole('status').filter({ hasText: 'Saved.' }),
    ).toBeVisible();
    expect(sent).toEqual([{ enabled: true }]);
    expect(
      await page.evaluate(
        () =>
          document.documentElement.scrollWidth -
          document.documentElement.clientWidth,
      ),
    ).toBe(0);
    const results = await new AxeBuilder({ page })
      .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'])
      .analyze();
    expect(results.violations).toEqual([]);
  });
}
