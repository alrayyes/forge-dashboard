import AxeBuilder from '@axe-core/playwright';
import { expect, type Page } from '@playwright/test';
import { test } from './server-fixture';

// Replacing the GitHub App from Settings -> Connections (#8912). Why no lower
// layer proves it: the steps live on the real page, under its CSP, at phone
// width, and end in a form the browser posts to another origin. What each
// answer means is web/src/lib/features/connections/replacement.test.ts, and
// what the server does is internal/api. GitHub is never contacted.

test.afterEach(async ({ page }) => {
  await page.unrouteAll({ behavior: 'wait' });
});

const app = {
  active: true,
  appId: 100200,
  clientId: 'Iv1.demo',
  slug: 'demo-forge-board',
  name: 'demo-forge-board',
  owner: 'octo-demo',
  settingsUrl: 'https://github.com/settings/apps/demo-forge-board',
  missingPermissions: null,
  permissionsUrl:
    'https://github.com/settings/apps/demo-forge-board/permissions',
  installations: [],
  webhook: 'unmanaged',
};

const replacement = (oldAppGone: boolean) => ({
  oldAppGone,
  oldAppMissing: false,
  owner: 'octo-demo',
  ownerType: 'User',
  deleteUrl: 'https://github.com/settings/apps/demo-forge-board/advanced',
  appsUrl: 'https://github.com/settings/apps',
});

const status = (unfinished: unknown) => ({
  app,
  canSave: true,
  savedUnreadable: false,
  publicAddress: true,
  urls: { homepage: '', callback: '', setup: '' },
  replacement: unfinished,
});

const BASE = '/api/v1/connections/github/app';

async function answer(page: Page) {
  let now: ReturnType<typeof replacement> | null = null;
  let deleted = false;
  await page.route(
    (url) => url.pathname.startsWith(BASE),
    (route) => {
      const path = new URL(route.request().url()).pathname.slice(BASE.length);
      const method = route.request().method();
      if (path === '/replacement' && method === 'POST') {
        now = replacement(false);
      }
      if (path === '/replacement' && method === 'DELETE') now = null;
      if (path === '/replacement/check') {
        if (!deleted) {
          deleted = true;
          return route.fulfill({
            status: 409,
            json: { error: 'still there', code: 'old_app_exists' },
          });
        }
        now = replacement(true);
        return route.fulfill({
          json: { status: status(now), signInRemoved: true, revoked: null },
        });
      }
      if (path === '/manifest') {
        return route.fulfill({
          json: {
            postUrl: 'https://github.com/settings/apps/new?state=abc',
            manifest: { name: 'forge-board-k3x9qd', public: false },
            expiresAt: '2026-12-27T13:45:00Z',
          },
        });
      }
      return route.fulfill({ json: status(now) });
    },
  );
}

async function expectNoViolations(page: Page) {
  const results = await new AxeBuilder({ page })
    .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'])
    .analyze();
  expect(results.violations).toEqual([]);
}

async function expectNoSideScroll(page: Page) {
  const over = await page.evaluate(
    () => document.documentElement.scrollWidth - window.innerWidth,
  );
  expect(over).toBeLessThanOrEqual(0);
}

test('the app is deleted and recreated, and the note survives a reload', async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 900 });
  await answer(page);
  let posted = '';
  await page.route('https://github.com/**', (route) => {
    posted = route.request().postData() ?? '';
    return route.fulfill({ contentType: 'text/html', body: 'GitHub' });
  });
  await page.goto('/settings.html#connections');
  const press = (name: string) =>
    page.getByRole('button', { name, exact: true }).click();

  await press('Delete and recreate app');
  await expect(page.getByText('uninstalls it everywhere')).toBeVisible();
  await expectNoViolations(page);
  // The guard against the second half of a double click.
  await expect(async () => {
    await press('Continue');
    await expect(
      page.getByRole('heading', { name: /Step 1 of 2/ }),
    ).toBeVisible({ timeout: 1000 });
  }).toPass();
  await expect(
    page.getByRole('link', { name: /Open the Advanced page/ }),
  ).toHaveAttribute('href', replacement(false).deleteUrl);
  await expectNoViolations(page);
  await expectNoSideScroll(page);

  await press('I have deleted it');
  await expect(page.getByRole('alert')).toHaveText(
    'GitHub still has demo-forge-board. Delete it there, then try again.',
  );
  await press('I have deleted it');
  await expect(
    page.getByRole('heading', { name: /Step 2 of 2/ }),
  ).toBeFocused();
  await expectNoViolations(page);
  await expectNoSideScroll(page);

  await page.reload();
  await expect(
    page.getByText('Replacing demo-forge-board is not finished'),
  ).toBeVisible();
  await expect(page.getByText('App ID 100200')).toHaveCount(0);
  await expectNoViolations(page);

  await press('Finish replacing');
  await press('Create the new app');
  await expect.poll(() => posted).toContain('forge-board-k3x9qd');
});

test('cancelling before the delete changes nothing', async ({ page }) => {
  await answer(page);
  await page.goto('/settings.html#connections');
  const press = (name: string | RegExp) =>
    page.getByRole('button', { name, exact: true }).click();

  await press('Delete and recreate app');
  await expect(async () => {
    await press('Continue');
    await expect(
      page.getByRole('heading', { name: /Step 1 of 2/ }),
    ).toBeVisible({ timeout: 1000 });
  }).toPass();
  await press(/^Cancel: Step 1/);
  await expect(page.getByText('Nothing was changed.')).toBeVisible();
  await expect(
    page.getByRole('button', { name: 'Delete and recreate app' }),
  ).toBeFocused();
});
