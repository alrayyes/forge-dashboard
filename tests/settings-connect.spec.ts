import AxeBuilder from '@axe-core/playwright';
import { expect, type Locator, type Page } from '@playwright/test';
import { linkedSetupFacts } from './fixtures';
import { test } from './server-fixture';

// Connecting a forge from Settings -> Connections (#3951). What each card says
// and sends is web/src/lib/features/connections/, and the page around them is
// web/src/routes/(app)/settings-connect.component.ts. What needs a real browser journey
// is here: a sign-in that leaves and comes back, and a disconnect made on
// Account against the real server.

// Most tests here read the real response in a route handler, and a test can
// end while one is still reading. Wait for the handlers before the page closes,
// or the read fails with "Response has been disposed" (#5616).
test.afterEach(async ({ page }) => {
  await page.unrouteAll({ behavior: 'wait' });
});

async function answerSetup(page: Page, facts: typeof linkedSetupFacts) {
  await page.route(
    (url) => url.pathname === '/api/v1/setup',
    (route) => route.fulfill({ json: facts }),
  );
}

// The test server has no GitHub App and no connection, so what the server says
// about those is laid over its own settings answer.
async function answerSettings(page: Page, over: Record<string, unknown>) {
  await page.route(
    (url) => url.pathname === '/api/v1/settings',
    async (route) => {
      if (route.request().method() !== 'GET') return route.continue();
      const response = await route.fetch();
      await route.fulfill({
        json: { ...(await response.json()), ...over },
      });
    },
  );
}

async function expectNoViolations(page: Page) {
  const results = await new AxeBuilder({ page })
    .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'])
    .analyze();
  expect(results.violations).toEqual([]);
}

const card = (page: Page, forge: 'GitHub' | 'Forgejo') =>
  page.locator('.card').filter({
    has: page.getByRole('heading', { level: 2, name: forge, exact: true }),
  });

async function connectForgejo(page: Page) {
  const forgejo = card(page, 'Forgejo');
  await forgejo.getByLabel('Instance address').fill('https://git.example.com');
  await forgejo.getByLabel('Client ID').fill('client-123');
  await forgejo.getByRole('button', { name: 'Connect Forgejo' }).click();
}

for (const [width, scheme] of [
  [390, 'light'],
  [1280, 'dark'],
] as const) {
  test(`a failed sign-in with nothing linked stays on Settings and connecting returns there, ${width}px ${scheme}`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height: 900 });
    await page.emulateMedia({ colorScheme: scheme });
    // The real setup answer, nothing linked.
    await page.route(
      (url) => url.pathname === '/api/v1/setup',
      (route) => route.continue(),
    );
    await answerSettings(page, { githubOAuthConfigured: true });
    let sent: unknown;
    await page.route(
      (url) => url.pathname === '/api/v1/connections/forgejo',
      (route) => {
        sent = route.request().postDataJSON();
        return route.fulfill({
          json: {
            authorizeUrl: `${new URL(page.url()).origin}/settings.html?error=access_denied&forge=forgejo#connections`,
          },
        });
      },
    );

    await page.goto(
      '/settings.html?error=access_denied&forge=github#connections',
    );
    await expect(card(page, 'GitHub').getByRole('alert')).toContainText(
      'cancelled or denied',
    );
    await expect(page).toHaveURL(/\/settings\.html#connections$/);
    await page.waitForLoadState('networkidle');
    await expect(page).toHaveURL(/\/settings\.html/);
    await expectNoViolations(page);

    await connectForgejo(page);
    await expect(card(page, 'Forgejo').getByRole('alert')).toContainText(
      'cancelled or denied',
    );
    expect(sent).toEqual({
      instanceUrl: 'https://git.example.com',
      clientId: 'client-123',
      returnTo: 'settings',
    });
  });
}

// Disconnecting is done on Account (#8451). The real server forgets the
// address's link there, and Settings has to offer connecting again.
test('a disconnect on Account leaves Settings ready to connect again', async ({
  page,
}) => {
  await page.clock.install();
  const saved = await page.request.put('/api/v1/settings', {
    data: { forgejoUrl: 'https://git.example.com' },
  });
  expect(saved.ok()).toBe(true);
  // The test server has no Forgejo sign-in, so a linked account is laid over
  // the address it really holds, until the page disconnects it for real.
  let linked = true;
  await page.route(
    (url) => url.pathname === '/api/v1/connections/forgejo',
    (route) => {
      if (route.request().method() === 'DELETE') linked = false;
      return route.continue();
    },
  );
  await page.route(
    (url) => url.pathname === '/api/v1/settings',
    async (route) => {
      const response = await route.fetch();
      await route.fulfill({
        json: {
          ...(await response.json()),
          forgejoOAuthConnected: linked,
        },
      });
    },
  );
  await answerSetup(page, {
    ...linkedSetupFacts,
    forgejo: { ...linkedSetupFacts.forgejo, clientId: 'client-123' },
  });

  await page.goto('/account.html');
  await page
    .getByRole('button', { name: 'Disconnect from Forgejo', exact: true })
    .click();
  // Past the guard against a double click.
  await page.clock.runFor(500);
  await page
    .getByRole('button', { name: 'Confirm disconnect from Forgejo' })
    .click();
  await expect(page.locator('[data-forge="forgejo"]')).toContainText(
    'Not linked',
  );

  await page.goto('/settings.html#connections');
  const forgejo = card(page, 'Forgejo');
  await expect(forgejo.getByText('Not connected.')).toBeVisible();
  // Kept, so connecting again needs no typing.
  await expect(forgejo.getByLabel('Instance address')).toHaveValue(
    'https://git.example.com',
  );
  await expect(forgejo.getByLabel('Client ID')).toHaveValue('client-123');
  await expect(page.locator('#connections-save-bar')).toHaveCount(0);
});
