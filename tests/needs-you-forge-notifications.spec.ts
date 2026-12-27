import AxeBuilder from '@axe-core/playwright';
import { expect, type Page } from '@playwright/test';
import { installFakeStream } from './fake-stream-helper';
import { forgeHealth } from './forge-health-helper';
import { mainBranchesBody } from './main-branches-body-helper';
import { test } from './server-fixture';

// Forge notifications on the real pages (#8763): the line under Needs you, the
// two steps in Account and what Settings says about each forge. The states of
// each are component tests.
// Why a browser: the three pages have to compose the new parts and hold up at
// each width, with the colours and focus the real stylesheet gives them.

const FORGE = 'https://forge.example.test';

const hoursAgo = (hours: number) =>
  new Date(Date.now() - hours * 3_600_000).toISOString();

const notification = (number: number, kind: string, title: string) => ({
  forge: 'forgejo',
  fullName: 'demo-org/infra',
  number,
  title,
  url: `${FORGE}/demo-org/infra/issues/${number}`,
  kind,
  isPullRequest: kind === 'reviewRequest',
  at: hoursAgo(2),
  hideId: `notice-${number}`,
});

// The test server has no connection, so one is laid over its answers.
async function connected(page: Page) {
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
          forgejoUrl: FORGE,
          forgejoOAuthConfigured: true,
          forgejoOAuthConnected: true,
          forgejoLogin: 'demo-user',
        },
      });
    },
  );
}

async function holdsUp(page: Page) {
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
}

test.afterEach(async ({ page }) => {
  await page.unrouteAll({ behavior: 'wait' });
});

for (const [width, scheme] of [
  [390, 'light'],
  [1280, 'dark'],
] as const) {
  test(`forge notifications and turning them on, ${width}px ${scheme}`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height: 900 });
    await page.emulateMedia({ colorScheme: scheme });
    await connected(page);
    await installFakeStream(page);
    await page.route('**/api/v1/main-branches', (route) =>
      route.fulfill({
        json: mainBranchesBody({
          forges: [forgeHealth('forgejo')],
          generatedAt: new Date().toISOString(),
          branches: [],
        }),
      }),
    );
    await page.route('**/api/v1/forge-notifications', (route) =>
      route.fulfill({
        json: {
          forgejo: 'on',
          notifications: [
            notification(97, 'mention', 'Update terraform to v1.12.3'),
            notification(98, 'assigned', 'Rotate the demo certificate'),
            notification(99, 'reviewRequest', 'Add a health check'),
          ],
        },
      }),
    );
    const sent: unknown[] = [];
    await page.route(
      (url) => url.pathname === '/api/v1/connections/forgejo/notifications',
      (route) => {
        sent.push(route.request().postDataJSON());
        return route.fulfill({ status: 204 });
      },
    );
    // Step 1 opens the forge in a tab of its own.
    await page
      .context()
      .route(`${FORGE}/**`, (route) => route.fulfill({ body: 'Forgejo' }));

    await page.goto('/');
    const card = page.getByRole('region', { name: /Needs you/ });
    // A phone folds the card after two lines.
    if (width === 390)
      await card.getByRole('button', { name: 'Show 1 more' }).click();
    await expect(card).toContainText(
      'You were mentioned in demo-org/infra#97.',
    );
    await expect(card).toContainText(
      'Your review is requested on demo-org/infra#99.',
    );
    await holdsUp(page);

    await page.goto('/account.html');
    const popup = page.waitForEvent('popup');
    await page
      .getByRole('link', { name: 'Open Forgejo’s applications' })
      .click();
    await (await popup).close();
    await expect.poll(() => sent).toEqual([{ turnOn: true }]);
    await holdsUp(page);

    await page.goto('/settings.html#connections');
    await expect(
      page.getByRole('heading', {
        name: 'Mentions, assignments and review requests aren’t shown for GitHub',
      }),
    ).toBeVisible();
    await expect(
      page.getByRole('link', { name: 'Turn on in Account' }),
    ).toHaveAttribute('href', '/account.html#linked-accounts');
    await holdsUp(page);
  });
}
