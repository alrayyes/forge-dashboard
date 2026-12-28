import AxeBuilder from '@axe-core/playwright';
import { expect, type Page } from '@playwright/test';
import { test } from './server-fixture';

// Creating the GitHub App from Settings -> Connections (#5342). Why no lower
// layer proves it: the form is posted to another origin by the browser itself,
// from inside the settings page's own form, under the app's real CSP. What the
// form checks and every message is web/src/lib/features/connections/
// create-app.test.ts and create-app.component.ts. GitHub is never contacted:
// its address is answered here.

test.afterEach(async ({ page }) => {
  await page.unrouteAll({ behavior: 'wait' });
});

const none = {
  app: null,
  canSave: true,
  savedUnreadable: false,
  publicAddress: true,
  urls: { homepage: '', callback: '', setup: '' },
  replacement: null,
};

const manifest = { name: 'forge-board-1', public: false };

async function answer(page: Page) {
  const asked: unknown[] = [];
  await page.route(
    (url) => url.pathname === '/api/v1/connections/github/app',
    (route) => route.fulfill({ json: none }),
  );
  await page.route(
    (url) => url.pathname === '/api/v1/connections/github/app/manifest',
    (route) => {
      asked.push(route.request().postDataJSON());
      return route.fulfill({
        json: {
          postUrl: 'https://github.com/settings/apps/new?state=abc',
          manifest,
          expiresAt: '2026-12-05T13:45:00Z',
        },
      });
    },
  );
  return asked;
}

async function expectNoViolations(page: Page) {
  const results = await new AxeBuilder({ page })
    .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'])
    .analyze();
  expect(results.violations).toEqual([]);
}

test('with no app the form posts the manifest to GitHub in the same tab', async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 900 });
  await page.emulateMedia({ colorScheme: 'light' });
  const asked = await answer(page);
  let posted: { method: string; body: string | null } | null = null;
  await page.route('https://github.com/**', (route) => {
    posted = {
      method: route.request().method(),
      body: route.request().postData(),
    };
    return route.fulfill({
      contentType: 'text/html',
      body: '<!doctype html><title>GitHub</title><h1>Register new GitHub App</h1>',
    });
  });
  // What saving the settings page would write, and any form it would submit.
  const writes: string[] = [];
  page.on('request', (req) => {
    const path = new URL(req.url()).pathname;
    if (req.method() !== 'GET' && path.startsWith('/api/v1/settings')) {
      writes.push(`${req.method()} ${path}`);
    }
  });
  const submits: string[] = [];
  await page.exposeFunction('noteSubmit', (id: string) => submits.push(id));
  await page.goto('/settings.html#connections');
  await page.evaluate(() => {
    document.addEventListener(
      'submit',
      (e) =>
        (window as unknown as { noteSubmit: (id: string) => void }).noteSubmit(
          (e.target as HTMLElement).id || 'form',
        ),
      true,
    );
  });

  const section = page.locator('.github-app');
  await expect(
    section.getByRole('button', { name: 'Create a GitHub App' }),
  ).toBeVisible();
  await expectNoViolations(page);

  // Enter in the field creates the app: it neither saves the page nor leaves.
  await section.getByRole('radio', { name: 'An organization' }).check();
  await section.getByRole('button', { name: 'Create a GitHub App' }).click();
  await expect(section.getByRole('alert')).toContainText(
    'Enter the organization',
  );
  await expectNoViolations(page);
  expect(asked).toEqual([]);

  await section.getByLabel('Organization name').fill('octo-demo');
  await section.getByLabel('Organization name').press('Enter');
  await expect(
    page.getByRole('heading', { name: 'Register new' }),
  ).toBeVisible();

  expect(asked).toEqual([
    { owner: 'octo-demo', webhook: true, returnTo: 'settings' },
  ]);
  // Enter created the app and did not also save the page.
  expect(submits).toEqual([]);
  expect(writes).toEqual([]);
  expect(posted).not.toBeNull();
  const sent = posted as unknown as { method: string; body: string | null };
  expect(sent.method).toBe('POST');
  expect(new URLSearchParams(sent.body ?? '').get('manifest')).toBe(
    JSON.stringify(manifest),
  );
});

test('a way back from GitHub with each error says what to do and passes axe', async ({
  page,
}) => {
  await answer(page);
  let scanned = false;
  for (const [code, words] of [
    ['app_creation_failed', /nothing was saved/],
    ['app_save_failed', /Delete the app on GitHub/],
    ['apply_failed', /created and saved/],
  ] as const) {
    await page.goto(`/settings.html?error=${code}&forge=github#connections`);
    const section = page.locator('.github-app');
    await expect(section.getByRole('alert')).toContainText(words);
    // The sign-in's own catch-all line does not say the opposite beside it.
    await expect(
      page.getByText(/Something went wrong (and nothing|saving the link)/),
    ).toHaveCount(0);
    if (!scanned) {
      await expectNoViolations(page);
      scanned = true;
    }
  }
});

test('entering an app by hand has copy buttons and a .pem chooser, and passes axe', async ({
  page,
  context,
}) => {
  await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  const urls = {
    homepage: 'https://board.example.test/',
    callback: 'https://board.example.test/auth/github/callback',
    setup: 'https://board.example.test/connections/github/setup',
  };
  await page.route(
    (url) => url.pathname === '/api/v1/connections/github/app',
    (route) => route.fulfill({ json: { ...none, urls } }),
  );
  const key =
    '-----BEGIN PRIVATE KEY-----\nDEMO-NOT-A-KEY\n-----END PRIVATE KEY-----\n';
  for (const width of [390, 768, 1280]) {
    await page.setViewportSize({ width, height: 900 });
    // A fresh load each time: the same address with a hash is no reload, and
    // the form opened at the last width would still be open.
    await page.goto('about:blank');
    await page.goto('/settings.html#connections');
    const section = page.locator('.github-app');
    await section
      .getByRole('button', { name: 'Enter an existing app instead' })
      .click();
    await expect(section.getByText('Permissions to set')).toBeVisible();
    await expectNoViolations(page);

    await section.getByRole('button', { name: 'Copy callback URL' }).click();
    await expect(
      section.getByRole('status').filter({ hasText: 'Copied' }),
    ).toHaveCount(1);
    expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(
      urls.callback,
    );

    await section.locator('input[type="file"]').setInputFiles({
      name: 'demo-app.pem',
      mimeType: 'application/x-pem-file',
      buffer: Buffer.from(key),
    });
    await expect(
      section.getByLabel('Private key', { exact: true }),
    ).toHaveValue(key);
    await expect(section.getByText('Key read from demo-app.pem')).toBeVisible();
    await expectNoViolations(page);
  }
});
