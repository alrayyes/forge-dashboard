import AxeBuilder from '@axe-core/playwright';
import { expect } from '@playwright/test';
import { addOwnerPasskey, test } from './server-fixture';
import { addVirtualAuthenticator } from './webauthn-helper';

// The sign-in tests on a server with one owner. The page starts signed in as
// that owner; a test about a visitor with no session clears its cookies first.
// What the sign-in card says and does on stand-in answers is in
// web/src/lib/login-page.component.ts.

test.describe('passkey login, one owner', { tag: '@smoke' }, () => {
  test('an unauthenticated visitor is redirected to the login page', async ({
    page,
    context,
  }) => {
    await context.clearCookies();

    await page.goto('/');

    await expect(page).toHaveURL(/\/login\.html$/);
  });

  test('dark mode chosen in Settings while signed in still applies on the login page after logging out', async ({
    page,
  }) => {
    // #352: theme is a Settings-only control now, not a header toggle —
    // login.html has no session at all, so it can only ever read the
    // cookie fast-cache, never the server; this proves that cache
    // actually gets written by Settings' own control, not just applied.
    await page.goto('/settings.html');
    await page.click('.theme-segmented label:has-text("Dark")');
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');

    await page.click('#account-button');
    await page.getByRole('button', { name: 'Sign out' }).click();
    await expect(page).toHaveURL(/\/login\.html$/);
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
  });

  test('the header of a signed-in page shows no username', async ({ page }) => {
    await page.goto('/pull-requests.html');
    // The footer's version only answers a session, so the session is in.
    await expect(page.locator('#footer-version')).toContainText('· dev build');
    await expect(page.locator('#whoami')).toHaveCount(0);
    await expect(page.locator('header')).not.toContainText('Owner');
  });

  test('log out, then log back in with the same passkey', async ({
    page,
    server,
  }) => {
    await addOwnerPasskey(page, server);
    await page.goto('/');
    await expect(page.locator('#footer-version')).toContainText('· dev build');

    await page.click('#account-button');
    await page.getByRole('button', { name: 'Sign out' }).click();
    await expect(page).toHaveURL(/\/login\.html$/);

    // A fresh page load after logout should redirect straight back to
    // login, proving the session was actually cleared server-side and
    // this isn't just the button changing what the page shows.
    await page.goto('/');
    await expect(page).toHaveURL(/\/login\.html$/);

    await page.click('#login-submit');

    await expect(page).toHaveURL(/\/$/, { timeout: 10000 });
    await expect(page.locator('#footer-version')).toContainText('· dev build');
  });

  // The forge's redirect, the card and the passkey ceremony together; where each
  // connect leads back to is the Go and sign-in.test.ts's job.
  test('a connect that outlived its session says so and leads on', async ({
    page,
    context,
    server,
  }) => {
    await addOwnerPasskey(page, server);
    await context.clearCookies();

    await page.goto('/api/v1/connections/forgejo/callback?code=c&state=s');
    await expect(page.locator('#session-ended')).toContainText(
      'Your session ended before the connection was saved.',
    );
    for (const width of [390, 768, 1280]) {
      await page.setViewportSize({ width, height: 900 });
      const results = await new AxeBuilder({ page })
        .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
        .analyze();
      expect(results.violations).toEqual([]);
    }

    await page.click('#login-submit');
    await expect(page).toHaveURL(/\/setup$/, { timeout: 10000 });
  });

  // The server's redirect, the card and the passkey ceremony together; which
  // values of next are followed is sign-in.test.ts's job.
  test('a signed-out link leads back to its page after signing in', async ({
    page,
    context,
    server,
  }) => {
    await addOwnerPasskey(page, server);
    await context.clearCookies();

    await page.goto('/pull-requests.html?q=fix');
    await expect(page.locator('#return-to')).toHaveText(
      "After signing in you'll return to Pull requests.",
    );
    for (const width of [390, 768, 1280]) {
      await page.setViewportSize({ width, height: 900 });
      const results = await new AxeBuilder({ page })
        .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
        .analyze();
      expect(results.violations).toEqual([]);
    }

    await page.click('#login-submit');

    await expect(page).toHaveURL(/\/pull-requests\.html\?q=fix$/, {
      timeout: 10000,
    });
  });

  test('an authenticator without the owner passkey signs nobody in', async ({
    page,
    context,
  }) => {
    await context.clearCookies();
    await addVirtualAuthenticator(page);

    await page.goto('/login.html');
    await page.click('#login-submit');

    await expect(page.locator('#status')).toHaveClass(/error/, {
      timeout: 10000,
    });
    await expect(page).toHaveURL(/\/login\.html$/);
  });
});

test.describe('the first visit', { tag: '@smoke' }, () => {
  test('registers the owner, who reaches the dashboard, and registration is closed afterwards', async ({
    page,
    freshServer,
  }) => {
    await addVirtualAuthenticator(page);
    await page.goto(`${freshServer.baseURL}/login.html`);
    await expect(page.locator('h1')).toHaveText('Set up Forge Board');
    await expect(page.locator('#register-form input')).toHaveCount(0);
    const results = await new AxeBuilder({ page })
      .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
      .analyze();
    expect(results.violations).toEqual([]);
    await page.click('#register-submit');

    await expect(page).toHaveURL(`${freshServer.baseURL}/setup`, {
      timeout: 10000,
    });
    // The fixture answers setup as already connected, so the way on is Continue.
    await page.getByRole('link', { name: 'Continue' }).click();
    await expect(page).toHaveURL(`${freshServer.baseURL}/`);
    await expect(page.locator('#footer-version')).toContainText('· dev build');

    await page.click('#account-button');
    await page.getByRole('button', { name: 'Sign out' }).click();
    await expect(page).toHaveURL(/\/login\.html$/);
    await page.goto(`${freshServer.baseURL}/login.html`);
    await expect(page.locator('h1')).toHaveText('Sign in to Forge Board');
    await expect(page.locator('#register-submit')).toHaveCount(0);
  });
});
