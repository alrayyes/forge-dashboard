import AxeBuilder from '@axe-core/playwright';
import { expect, type Page } from '@playwright/test';
import { test } from './server-fixture';

// The account button on the assembled app (#8450): the real session names it,
// the panel draws above the page under the header, and the phone gets the More
// sheet instead. The panel's own behaviour is AccountMenu.component.ts.

const tags = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'];
const account = (page: Page) => page.locator('#account-button');

for (const scheme of ['light', 'dark'] as const) {
  test(`at 1280px the account panel opens above the page, ${scheme}`, {
    tag: '@smoke',
  }, async ({ page }) => {
    await page.emulateMedia({ colorScheme: scheme });
    await page.setViewportSize({ width: 1280, height: 800 });
    await page.goto('/settings.html');

    await expect(account(page)).toHaveAccessibleName(/^Account: /);
    await account(page).click();
    const panel = page.locator('.account-panel');
    await expect(panel).toContainText('Signed in with a passkey');
    // Every row is on top where it is drawn, so nothing of the page covers it.
    for (const row of await panel.locator('.account-row').all()) {
      await row.click({ trial: true });
    }
    expect(
      (await new AxeBuilder({ page }).withTags(tags).analyze()).violations,
    ).toEqual([]);

    await page.keyboard.press('Escape');
    await expect(panel).toBeHidden();
    await expect(account(page)).toBeFocused();
  });

  test(`at 390px the More sheet starts with the account, ${scheme}`, {
    tag: '@smoke',
  }, async ({ page }) => {
    await page.emulateMedia({ colorScheme: scheme });
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto('/settings.html');

    await expect(account(page)).toBeHidden();
    await page.getByRole('button', { name: /^More/ }).click();
    const sheet = page.getByRole('dialog', { name: 'More' });
    await expect(sheet.locator('.more-row').first()).toContainText(
      'Account · signed in with a passkey',
    );
    expect(
      (await new AxeBuilder({ page }).withTags(tags).analyze()).violations,
    ).toEqual([]);
  });
}
