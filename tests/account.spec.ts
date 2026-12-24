import AxeBuilder from '@axe-core/playwright';
import { expect, type Page } from '@playwright/test';
import { test } from './server-fixture';
import { addVirtualAuthenticator } from './webauthn-helper';

// The Account page: who is signed in, the passkeys and the linked forge
// accounts (#8449).
test.describe('account page', () => {
  test.beforeEach(async ({ page }) => {
    // The passkey tests add a passkey with this virtual authenticator.
    await addVirtualAuthenticator(page);
  });

  test('says who is signed in and offers both forges to link', async ({
    page,
  }) => {
    await page.goto('/account.html');

    await expect(page).toHaveTitle('Account — Forge Board');
    await expect(
      page.getByRole('heading', { level: 1, name: 'Account' }),
    ).toBeVisible();
    await expect(page.locator('#signed-in')).toContainText('passkey');
    for (const forge of ['github', 'forgejo']) {
      await expect(page.locator(`[data-forge="${forge}"]`)).toContainText(
        'Not linked',
      );
    }
  });

  test('an old link to the passkeys on Settings lands here', async ({
    page,
  }) => {
    await page.goto('/settings.html#passkeys');

    await expect(page).toHaveURL(/\/account\.html$/);
    await expect(page.locator('#passkey-list li')).toHaveCount(1);
  });

  for (const width of [390, 1280]) {
    for (const colorScheme of ['light', 'dark'] as const) {
      test(`has no accessibility violations at ${width}px in ${colorScheme}`, async ({
        page,
      }) => {
        await page.setViewportSize({ width, height: 900 });
        await page.emulateMedia({ colorScheme });
        await page.goto('/account.html');
        await expect(page.locator('#passkey-list li')).toHaveCount(1);
        await expect(page.locator('[data-forge="forgejo"]')).toBeVisible();

        const { violations } = await new AxeBuilder({ page })
          .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
          .analyze();
        expect(violations).toEqual([]);
        expect(
          await page.evaluate(
            () =>
              document.documentElement.scrollWidth <=
              document.documentElement.clientWidth,
          ),
        ).toBe(true);
      });
    }
  }

  test.describe('Passkeys (#355)', () => {
    test('the initial passkey is listed, and as the only way in its Remove is locked with the reason', async ({
      page,
    }) => {
      let deleted = false;
      page.on('request', (r) => {
        if (r.method() === 'DELETE') deleted = true;
      });
      await page.goto('/account.html');

      const items = page.locator('#passkey-list li');
      await expect(items).toHaveCount(1);
      await expect(items.first()).toContainText('Initial passkey');
      await expect(items.first()).toContainText('Created');
      const remove = items.first().getByRole('button', { name: 'Remove' });
      await expect(remove).toHaveAttribute('aria-disabled', 'true');
      await expect(page.locator('#passkey-remove-locked')).toContainText(
        'only way to sign in',
      );
      await expect(remove).toHaveAccessibleDescription(/only way to sign in/);
      // Announced unavailable, so Playwright would wait for it to be enabled.
      await remove.click({ force: true });
      await expect(items).toHaveCount(1);
      expect(deleted).toBe(false);
      await expect(page.locator('#passkey-empty')).toBeHidden();
    });

    test('adding a second passkey lists both, and the Remove button becomes enabled', async ({
      page,
    }) => {
      await page.goto('/account.html');

      await page.fill('#passkey-label', 'YubiKey');
      await page.click('#passkey-form button[type="submit"]');

      await expect(page.locator('#passkey-status')).toHaveText(
        'Added "YubiKey".',
      );
      const items = page.locator('#passkey-list li');
      await expect(items).toHaveCount(2);
      await expect(items.nth(1)).toContainText('YubiKey');
      await expect(
        items.first().getByRole('button', { name: 'Remove' }),
      ).toBeEnabled();
      await expect(
        items.nth(1).getByRole('button', { name: 'Remove' }),
      ).toBeEnabled();
    });

    test('a name of 64 characters is added, counting characters rather than UTF-16 units', async ({
      page,
    }) => {
      await page.goto('/account.html');
      const name = '\u{1F511}'.repeat(64);

      await page.fill('#passkey-label', name);
      await page.click('#passkey-form button[type="submit"]');

      await expect(page.locator('#passkey-status')).toHaveText(
        `Added "${name}".`,
      );
      await expect(page.locator('#passkey-list li')).toHaveCount(2);
    });

    test('a name of 65 characters is refused next to the field before any passkey prompt', async ({
      page,
    }) => {
      let ceremonyStarted = false;
      await page.route('**/api/v1/auth/credentials/begin', (route) => {
        ceremonyStarted = true;
        return route.continue();
      });
      await page.goto('/account.html');
      const input = page.locator('#passkey-label');

      await input.fill('\u{1F511}'.repeat(65));
      await page.click('#passkey-form button[type="submit"]');

      const error = page
        .getByRole('alert')
        .filter({ hasText: 'at most 64 characters' });
      await expect(error).toBeVisible();
      await expect(input).toHaveAttribute('aria-invalid', 'true');
      await expect(input).toHaveAttribute(
        'aria-describedby',
        (await error.getAttribute('id')) ?? '',
      );
      expect((await scan(page)).violations).toEqual([]);
      expect(ceremonyStarted).toBe(false);
      await expect(page.locator('#passkey-list li')).toHaveCount(1);

      await input.fill('\u{1F511}'.repeat(64));
      await expect(error).toBeHidden();
      await expect(input).not.toHaveAttribute('aria-invalid', 'true');
    });

    test('a refusal of the name from the server shows next to the field', async ({
      page,
    }) => {
      await page.route('**/api/v1/auth/credentials/finish*', (route) =>
        route.fulfill({
          status: 400,
          contentType: 'application/json',
          body: JSON.stringify({ error: 'refused here', field: 'label' }),
        }),
      );
      await page.goto('/account.html');
      const input = page.locator('#passkey-label');

      await input.fill('YubiKey');
      await page.click('#passkey-form button[type="submit"]');

      await expect(
        page.getByRole('alert').filter({ hasText: 'refused here' }),
      ).toBeVisible();
      await expect(input).toHaveAttribute('aria-invalid', 'true');
      await expect(page.locator('#passkey-status')).toHaveText('');
      expect((await scan(page)).violations).toEqual([]);
    });

    test('removing a passkey when more than one exists removes just that one', async ({
      page,
    }) => {
      await page.goto('/account.html');
      await page.fill('#passkey-label', 'YubiKey');
      await page.click('#passkey-form button[type="submit"]');
      await expect(page.locator('#passkey-list li')).toHaveCount(2);

      await page
        .locator('#passkey-list li')
        .nth(1)
        .getByRole('button', { name: 'Remove' })
        .click();

      await expect(page.locator('#passkey-status')).toHaveText('Removed.');
      const items = page.locator('#passkey-list li');
      await expect(items).toHaveCount(1);
      await expect(items.first()).toContainText('Initial passkey');
    });

    // Renaming: the owner keeps a password manager and a security key and
    // has to tell them apart.
    const scan = (page: Page) =>
      new AxeBuilder({ page })
        .include('#passkeys')
        .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
        .analyze();

    test('renaming from the keyboard saves the name, announces it, returns focus to Rename and survives a reload', async ({
      page,
    }) => {
      await page.goto('/account.html');
      const rename = page.getByRole('button', {
        name: 'Rename Initial passkey',
      });
      await rename.focus();
      await page.keyboard.press('Enter');

      const input = page.getByLabel('New name for Initial passkey');
      await expect(input).toBeFocused();
      expect((await scan(page)).violations).toEqual([]);
      await page.keyboard.type('Proton Pass');
      await page.keyboard.press('Enter');

      const status = page.locator('#passkey-status');
      await expect(status).toHaveText('Renamed to "Proton Pass".');
      await expect(status).toHaveAttribute('aria-live', 'polite');
      await expect(page.locator('#passkey-list li').first()).toContainText(
        'Proton Pass',
      );
      await expect(
        page.getByRole('button', { name: 'Rename Proton Pass' }),
      ).toBeFocused();
      expect((await scan(page)).violations).toEqual([]);

      await page.reload();
      await expect(page.locator('#passkey-list li').first()).toContainText(
        'Proton Pass',
      );
    });

    test('Escape and Cancel leave the name alone and return focus to Rename', async ({
      page,
    }) => {
      await page.goto('/account.html');
      const rename = page.getByRole('button', {
        name: 'Rename Initial passkey',
      });

      await rename.click();
      await page.keyboard.type(' changed');
      await page.keyboard.press('Escape');
      await expect(rename).toBeFocused();
      await expect(page.locator('#passkey-list li').first()).toContainText(
        'Initial passkey',
      );

      await rename.click();
      await page.getByRole('button', { name: 'Cancel' }).click();
      await expect(rename).toBeFocused();
      await expect(page.getByLabel(/New name for/)).toHaveCount(0);
    });

    test('a blank name is refused with a message tied to the field, and nothing changes', async ({
      page,
    }) => {
      await page.goto('/account.html');
      await page
        .getByRole('button', { name: 'Rename Initial passkey' })
        .click();
      const input = page.getByLabel('New name for Initial passkey');
      await input.fill('   ');
      await page.getByRole('button', { name: 'Save' }).click();

      const error = page
        .getByRole('alert')
        .filter({ hasText: 'Give the passkey' });
      await expect(error).toBeVisible();
      await expect(input).toHaveAttribute('aria-invalid', 'true');
      await expect(input).toHaveAttribute(
        'aria-describedby',
        (await error.getAttribute('id')) ?? '',
      );
      expect((await scan(page)).violations).toEqual([]);

      await page.reload();
      await expect(page.locator('#passkey-list li').first()).toContainText(
        'Initial passkey',
      );
    });

    test('64 emoji are a valid name, counted as characters, and save', async ({
      page,
    }) => {
      await page.goto('/account.html');
      await page
        .getByRole('button', { name: 'Rename Initial passkey' })
        .click();
      const input = page.getByLabel('New name for Initial passkey');
      const name = '\u{1F511}'.repeat(64);

      await input.fill(name);
      await expect(input).toHaveValue(name);
      await page.getByRole('button', { name: 'Save' }).click();

      await expect(page.locator('#passkey-status')).toHaveText(
        `Renamed to "${name}".`,
      );
      await expect(page.locator('#passkey-list li').first()).toContainText(
        name,
      );
    });

    test('a name of 65 characters is refused next to the rename field before anything is sent', async ({
      page,
    }) => {
      let patched = false;
      await page.route('**/api/v1/auth/credentials/*', (route) => {
        if (route.request().method() !== 'PATCH') return route.continue();
        patched = true;
        return route.continue();
      });
      await page.goto('/account.html');
      await page
        .getByRole('button', { name: 'Rename Initial passkey' })
        .click();
      const input = page.getByLabel('New name for Initial passkey');

      await input.fill('\u{1F511}'.repeat(65));
      await page.getByRole('button', { name: 'Save' }).click();

      const error = page
        .getByRole('alert')
        .filter({ hasText: 'at most 64 characters' });
      await expect(error).toBeVisible();
      await expect(input).toHaveAttribute('aria-invalid', 'true');
      await expect(input).toHaveAttribute(
        'aria-describedby',
        (await error.getAttribute('id')) ?? '',
      );
      expect((await scan(page)).violations).toEqual([]);
      expect(patched).toBe(false);

      await input.fill('\u{1F511}'.repeat(64));
      await expect(error).toBeHidden();
      await expect(input).not.toHaveAttribute('aria-invalid', 'true');
    });

    test('a refusal of the new name from the server shows its message', async ({
      page,
    }) => {
      await page.goto('/account.html');
      await page
        .getByRole('button', { name: 'Rename Initial passkey' })
        .click();
      const input = page.getByLabel('New name for Initial passkey');
      await input.fill('Proton Pass');

      await page.route('**/api/v1/auth/credentials/*', (route) =>
        route.request().method() === 'PATCH'
          ? route.fulfill({
              status: 400,
              contentType: 'application/json',
              body: JSON.stringify({ error: 'refused here', field: 'label' }),
            })
          : route.continue(),
      );
      await page.getByRole('button', { name: 'Save' }).click();
      const error = page.getByRole('alert').filter({ hasText: 'refused here' });
      await expect(error).toBeVisible();
      await expect(input).toBeVisible();
      expect((await scan(page)).violations).toEqual([]);
    });

    test('a name is shown as text, never as markup', async ({ page }) => {
      await page.goto('/account.html');
      await page
        .getByRole('button', { name: 'Rename Initial passkey' })
        .click();
      await page.getByLabel('New name for Initial passkey').fill('<b>key</b>');
      await page.getByRole('button', { name: 'Save' }).click();

      const first = page.locator('#passkey-list li').first();
      await expect(first).toContainText('<b>key</b>');
      await expect(first.locator('b')).toHaveCount(0);
    });

    test('a passkey with no name is listed by when it was added', async ({
      page,
    }) => {
      await page.route('**/api/v1/auth/credentials', async (route) => {
        if (route.request().method() !== 'GET') return route.continue();
        const res = await route.fetch();
        const list = await res.json();
        await route.fulfill({
          response: res,
          json: list.map((c: object) => ({ ...c, label: '' })),
        });
      });
      await page.goto('/account.html');

      const first = page.locator('#passkey-list li').first();
      await expect(first).toContainText(/Passkey added \w+/);
      await expect(
        first.getByRole('button', { name: /^Rename Passkey added/ }),
      ).toBeVisible();
    });
  });
});
