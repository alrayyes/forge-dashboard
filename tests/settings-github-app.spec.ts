import AxeBuilder from '@axe-core/playwright';
import { expect, type Page } from '@playwright/test';
import { test } from './server-fixture';

// The GitHub App section of Settings -> Connections (#5341). What it says and
// sends is web/src/lib/features/connections/github-app.component.ts; here it is
// the real page around it, axe, and the phone layout. The test server has no
// app, so the app routes are answered here.

test.afterEach(async ({ page }) => {
  await page.unrouteAll({ behavior: 'wait' });
});

const saved = {
  source: 'saved',
  active: false,
  appId: 42,
  clientId: 'Iv1.demo',
  slug: 'demo-forge-board',
  name: 'demo-forge-board',
  owner: 'octo-demo',
  settingsUrl: 'https://github.com/apps/demo-forge-board',
  fallback: { source: 'server', appId: 7, name: 'demo-server-app' },
  missingPermissions: null,
  webhook: 'unmanaged',
};

const server = {
  ...saved,
  source: 'server',
  active: true,
  appId: 7,
  slug: 'demo-server-app',
  name: 'demo-server-app',
  settingsUrl: 'https://github.com/apps/demo-server-app',
  fallback: null,
};

const status = (over: Record<string, unknown>) => ({
  app: saved,
  canSave: true,
  savedUnreadable: false,
  publicAddress: true,
  urls: { homepage: '', callback: '', setup: '' },
  ...over,
});

async function answerApp(
  page: Page,
  read: unknown,
  removed?: unknown,
  put?: { code: number; json: unknown },
): Promise<string[]> {
  const methods: string[] = [];
  await page.route(
    (url) => url.pathname === '/api/v1/connections/github/app',
    (route) => {
      const method = route.request().method();
      methods.push(method);
      if (method === 'PUT' && put) {
        return route.fulfill({ status: put.code, json: put.json });
      }
      return route.fulfill({
        json:
          method === 'DELETE'
            ? { status: removed, signInRemoved: false, revoked: null }
            : read,
      });
    },
  );
  return methods;
}

async function expectNoViolations(page: Page) {
  const results = await new AxeBuilder({ page })
    .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'])
    .analyze();
  expect(results.violations).toEqual([]);
}

for (const [width, scheme] of [
  [390, 'light'],
  [1280, 'dark'],
] as const) {
  test(`a saved app is named and reset after a confirmation, ${width}px ${scheme}`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height: 900 });
    await page.emulateMedia({ colorScheme: scheme });
    const methods = await answerApp(page, status({}), status({ app: server }));
    await page.goto('/settings.html#connections');

    const section = page.locator('.github-app');
    await expect(section.getByText('demo-forge-board')).toBeVisible();
    await expect(section.getByText('Saved here')).toBeVisible();
    await expectNoViolations(page);

    await section.getByRole('button', { name: 'Reset to default' }).click();
    await expect(
      section.getByRole('heading', { name: 'Reset to demo-server-app?' }),
    ).toBeVisible();
    await expect(
      section.getByRole('button', { name: 'Confirm reset' }),
    ).toBeFocused();
    await expectNoViolations(page);
    // No sideways scrolling at 390px.
    expect(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= window.innerWidth,
      ),
    ).toBe(true);

    await page.waitForTimeout(450);
    await section.getByRole('button', { name: 'Confirm reset' }).click();
    await expect(section.locator('.done')).toHaveText(
      "Reset to the server's app.",
    );
    await expect(
      section.getByText("From the server's configuration"),
    ).toBeVisible();
    expect(methods).toEqual(['GET', 'DELETE']);
    await expectNoViolations(page);
  });
}

test('an unreadable saved app is announced and removable', async ({ page }) => {
  await answerApp(
    page,
    status({ savedUnreadable: true, app: null }),
    status({ app: null }),
  );
  await page.goto('/settings.html#connections');

  const section = page.locator('.github-app');
  await expect(section.getByRole('alert')).toContainText("can't open it");
  await expectNoViolations(page);
  await section.getByRole('button', { name: 'Remove saved app' }).click();
  await expect(
    section.getByRole('heading', { name: 'Remove the saved app?' }),
  ).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(
    section.getByRole('button', { name: 'Remove saved app' }),
  ).toBeFocused();
});

// The card is mounted by the GitHub sign-in, which the page shows once the
// settings are read. With them unreadable there is no GitHub part to Settings
// at all, so no app card and no read of the app either.
test('the app card waits for the settings to be read', async ({ page }) => {
  const methods = await answerApp(page, status({}));
  await page.route(
    (url) => url.pathname === '/api/v1/settings',
    (route) => route.fulfill({ status: 500, json: { error: 'unreadable' } }),
  );
  await page.goto('/settings.html#connections');

  await expect(page.getByRole('heading', { name: 'GitHub' })).toBeVisible();
  await expect(page.locator('.github-app')).toHaveCount(0);
  expect(methods).toEqual([]);
});

for (const [width, scheme] of [
  [390, 'light'],
  [1280, 'dark'],
] as const) {
  test(`an app entered by hand is checked, marked and saved, ${width}px ${scheme}`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height: 900 });
    await page.emulateMedia({ colorScheme: scheme });
    const methods = await answerApp(page, status({ app: null }), undefined, {
      code: 400,
      json: {
        error: 'The private key does not belong to this App ID.',
        field: 'privateKey',
      },
    });
    await page.goto('/settings.html#connections');

    const section = page.locator('.github-app');
    await expect(section.getByLabel('Client secret')).toHaveAttribute(
      'type',
      'password',
    );
    await expectNoViolations(page);

    // Nothing typed: every field says so, beside itself, and none is sent.
    await section.getByRole('button', { name: 'Save GitHub App' }).click();
    await expect(section.getByLabel('App ID')).toBeFocused();
    await expect(section.getByLabel('App ID')).toHaveAttribute(
      'aria-invalid',
      'true',
    );
    await expect(section.getByLabel('App ID')).toHaveAccessibleDescription(
      /Enter the App ID/,
    );
    expect(methods).toEqual(['GET']);
    await expectNoViolations(page);

    // The server refuses the key: the message sits beside the key.
    await section.getByLabel('App ID').fill('42');
    await section.getByLabel('Client ID').fill('Iv1.demo');
    await section.getByLabel('Client secret').fill('shh');
    await section
      .getByLabel('Private key')
      .fill(
        '-----BEGIN RSA PRIVATE KEY-----\nabc\n-----END RSA PRIVATE KEY-----',
      );
    await section.getByRole('button', { name: 'Save GitHub App' }).click();
    await expect(section.getByLabel('Private key')).toBeFocused();
    await expect(section.getByLabel('Private key')).toHaveAccessibleDescription(
      /does not belong to this App ID/,
    );
    expect(methods).toEqual(['GET', 'PUT']);
    expect(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= window.innerWidth,
      ),
    ).toBe(true);
    await expectNoViolations(page);
  });
}
