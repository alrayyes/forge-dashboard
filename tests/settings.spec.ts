import { expect } from '@playwright/test';
import { test } from './server-fixture';
import { addVirtualAuthenticator } from './webauthn-helper';

// What needs the built app or a real server: the prerendered page before it is
// wired up, reloads, navigation, and what the server keeps. The rest of the
// Settings page is web/src/routes/(app)/settings-journeys.component.ts.
test.describe('settings page', () => {
  test.beforeEach(async ({ page }) => {
    await addVirtualAuthenticator(page);
  });

  test.describe('theme control (#352)', () => {
    // #529: the real race wasn't a slow assertion — it's that
    // selectTheme's own PUT (web/src/routes/(app)/settings/+page.svelte)
    // fires and forgets, so a reload issued before it lands can beat it
    // to the server. The root layout's syncThemeFromServer then runs on
    // the fresh page's mount, GETs the still-unsaved (stale) theme, finds
    // it disagrees with the cookie the pre-paint script just applied, and "reconciles"
    // by overwriting the cookie and clearing data-theme back out — a
    // permanent wrong value, not a slow-to-arrive correct one, so no
    // amount of extra timeout on the later assertion would have fixed it
    // reliably. Waiting for the PUT's own response before reloading is
    // what actually closes the race.
    test('a choice survives a reload and following to another page', async ({
      page,
    }) => {
      await page.goto('/settings.html#display');
      await Promise.all([
        page.waitForResponse(
          (res) =>
            res.url().includes('/api/v1/settings/theme') &&
            res.request().method() === 'PUT',
        ),
        page.click('.theme-segmented label:has-text("Dark")'),
      ]);
      await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');

      await page.reload();
      await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
      await expect(
        page.locator('.theme-segmented input[value="dark"]'),
      ).toBeChecked();

      await page.goto('/');
      await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
    });

    // #548: unlike the race above, this one isn't closed by awaiting the
    // PUT before reloading — a real user's reload doesn't know to wait.
    // The save is held here so its own then/catch/finally never run in
    // this tab at all before the reload, and the reload's own GET
    // (syncThemeFromServer, web/src/lib/ui/theme.ts) is left seeing the
    // still-unsaved server value, the exact "hadn't landed yet" state
    // the ticket describes — deterministic, not a race against real
    // network timing.
    test('a choice survives a reload that outraces its own save', async ({
      page,
    }) => {
      await page.goto('/settings.html#display');

      let releasePut: () => void = () => {};
      const putHeld = new Promise<void>((resolve) => {
        releasePut = resolve;
      });
      let firstPutIntercepted = false;
      await page.route('**/api/v1/settings/theme', async (route) => {
        if (route.request().method() === 'PUT' && !firstPutIntercepted) {
          firstPutIntercepted = true;
          await putHeld;
          try {
            await route.abort();
          } catch {
            /* the tab that made this request already navigated away */
          }
          return;
        }
        await route.continue();
      });

      await page.click('.theme-segmented label:has-text("Dark")');
      await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');

      await page.reload();
      await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
      await expect(
        page.locator('.theme-segmented input[value="dark"]'),
      ).toBeChecked();

      releasePut();

      // Not just displayed correctly on this load — the save needs to
      // actually land server-side too, or the very next real reload
      // would revert it right back.
      await expect(async () => {
        const res = await page.request.get('/api/v1/settings/theme');
        expect((await res.json()).theme).toBe('dark');
      }).toPass();
    });

    // #7289: the page is prerendered, so the control shows before its handler
    // is attached. The app's scripts are held to make that window certain.
    test('a choice made before the page has wired up the control applies', async ({
      page,
    }) => {
      let release: () => void = () => {};
      const held = new Promise<void>((resolve) => {
        release = resolve;
      });
      await page.route('**/_app/immutable/**/*.js', async (route) => {
        await held;
        await route.continue();
      });
      await page.goto('/settings.html#display', { waitUntil: 'commit' });
      await page.click('.theme-segmented label:has-text("Dark")');
      release();

      await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
      await expect(
        page.locator('.theme-segmented input[value="dark"]'),
      ).toBeChecked();
      await expect(async () => {
        const res = await page.request.get('/api/v1/settings/theme');
        expect((await res.json()).theme).toBe('dark');
      }).toPass();
    });

    // #7289: the same window with a theme already saved. The reads made on
    // load answer with that old theme, after the pick has been saved.
    for (const { saved, label, value } of [
      { saved: 'dark', label: 'Light', value: 'light' },
      { saved: 'light', label: 'Dark', value: 'dark' },
      { saved: 'dark', label: 'System', value: '' },
    ]) {
      test(`with ${saved} saved, ${label} picked before the page is wired up applies`, async ({
        page,
        context,
        baseURL,
      }) => {
        await page.request.put('/api/v1/settings/theme', {
          data: { theme: saved },
        });
        await context.addCookies([
          { name: 'forge-board-theme', value: saved, url: baseURL },
        ]);
        let release: () => void = () => {};
        const held = new Promise<void>((resolve) => {
          release = resolve;
        });
        await page.route('**/_app/immutable/**/*.js', async (route) => {
          await held;
          await route.continue();
        });
        let answerReads: () => void = () => {};
        const saveAnswered = new Promise<void>((resolve) => {
          answerReads = resolve;
        });
        const puts: unknown[] = [];
        page.on('request', (req) => {
          if (req.method() === 'PUT') puts.push(req.postDataJSON());
        });
        page.on('response', (res) => {
          if (res.request().method() === 'PUT') answerReads();
        });
        for (const url of ['**/api/v1/settings/theme', '**/api/v1/settings']) {
          await page.route(url, async (route) => {
            if (route.request().method() !== 'GET') return route.continue();
            const response = await route.fetch();
            const body = await response.json();
            await saveAnswered;
            await route.fulfill({
              response,
              json: { ...body, theme: saved },
            });
          });
        }
        await page.goto('/settings.html#display', { waitUntil: 'commit' });
        await page.click(`.theme-segmented label:has-text("${label}")`);
        const settingsRead = page.waitForResponse(
          (res) => new URL(res.url()).pathname === '/api/v1/settings',
        );
        release();
        await settingsRead;
        // The settings answer has been applied once its fields are on.
        await expect(page.locator('#renovate-rebase-label')).toBeEnabled();

        await expect(
          page.locator(`.theme-segmented input[value="${value}"]`),
        ).toBeChecked();
        await expect
          .poll(() => page.locator('html').getAttribute('data-theme'))
          .toBe(value || null);
        const res = await page.request.get('/api/v1/settings/theme');
        expect((await res.json()).theme).toBe(value);
        expect(puts).toEqual([{ theme: value }]);
      });
    }
  });

  test('the header settings link reaches the settings page', async ({
    page,
  }) => {
    await page.goto('/pull-requests.html');
    await page.locator('#account-button').click();
    await page.locator('.account-panel a[href="/settings.html"]').click();
    await expect(page).toHaveURL(/\/settings\.html$/);
    await expect(page.locator('.settings-header h1')).toHaveText('Settings');
  });

  test('saved settings persist across a reload', async ({ page }) => {
    await page.goto('/settings.html#connections');

    await page.fill('#forgejo-url', 'https://git.example.com');
    await page.click('#save-connections-button');

    await expect(page.locator('#connections-status')).toHaveText('Saved.');

    await page.reload();

    await expect(page.locator('#forgejo-url')).toHaveValue(
      'https://git.example.com',
    );
  });

  test('the Renovate rebase label persists across a reload', async ({
    page,
  }) => {
    await page.goto('/settings.html#behaviour');

    await expect(page.locator('#renovate-rebase-label-field')).toBeVisible();
    await page.fill('#renovate-rebase-label', 'retry');
    await page.press('#renovate-rebase-label', 'Enter');

    await expect(page.locator('#renovate-rebase-label-status')).toHaveText(
      'Saved.',
    );

    await page.reload();

    await expect(page.locator('#renovate-rebase-label-field')).toBeVisible();
    await expect(page.locator('#renovate-rebase-label')).toHaveValue('retry');
  });

  test.describe('API tokens', () => {
    test('reloading no longer shows the raw token, only its metadata', async ({
      page,
    }) => {
      await page.goto('/settings.html#integrations');
      await page.fill('#token-label', 'ci script');
      await page.click('#token-form button[type="submit"]');
      await expect(page.locator('#token-reveal-field')).toBeVisible();

      await page.reload();

      await expect(page.locator('#token-reveal-field')).toBeHidden();
      await expect(page.locator('#api-token-list li').first()).toContainText(
        'ci script',
      );
    });
  });
});
