import { expect } from '@playwright/test';
import { test } from './server-fixture';

// Leaving Settings with edits that are not saved asks first (#6206).
// https://github.com/alrayyes/forge-dashboard/issues/6206

test('a Connections edit marks its tab Unsaved and following a nav link asks first', {
  tag: '@smoke',
}, async ({ page }) => {
  await page.goto('/settings.html#connections');
  await expect(page.locator('#renovate-rebase-label')).toBeEnabled();
  const tab = page.locator('.settings-nav a[href="#connections"]');
  await expect(tab).not.toContainText('Unsaved');
  await page.locator('#github-username').fill('typed-not-saved');
  await expect(tab).toContainText('Unsaved');

  // Staying: the dialog is dismissed and the page, with the edit, stays.
  const asked: string[] = [];
  page.once('dialog', (dialog) => {
    asked.push(dialog.message());
    void dialog.dismiss();
  });
  await page.locator('a.brand').click();
  await expect.poll(() => asked.length).toBe(1);
  expect(asked[0]).toContain('unsaved changes');
  await expect(page).toHaveURL(/\/settings\.html/);
  await expect(page.locator('#github-username')).toHaveValue('typed-not-saved');

  // Leaving: accepted, the page goes.
  page.once('dialog', (dialog) => void dialog.accept());
  await page.locator('a.brand').click();
  await expect(page).not.toHaveURL(/\/settings\.html/);
});

test('switching group, or leaving a clean form, does not ask', {
  tag: '@smoke',
}, async ({ page }) => {
  let asked = 0;
  page.on('dialog', (dialog) => {
    asked += 1;
    void dialog.dismiss();
  });
  await page.goto('/settings.html#connections');
  await expect(page.locator('#renovate-rebase-label')).toBeEnabled();
  await page.locator('#github-username').fill('typed-not-saved');
  await page.locator('.settings-nav a[href="#display"]').click();
  await expect(
    page.locator('.settings-nav a[href="#display"]'),
  ).toHaveAttribute('aria-current', 'page');
  await page.locator('.settings-nav a[href="#connections"]').click();
  await page.getByRole('button', { name: 'Discard' }).click();
  await page.locator('a.brand').click();
  await expect(page).not.toHaveURL(/\/settings\.html/);
  expect(asked).toBe(0);
});
