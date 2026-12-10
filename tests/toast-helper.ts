import { expect, type Page } from '@playwright/test';

// Dismisses every error toast on the page, one by one, so a test can look at
// the row after the toasts are gone.
export async function dismissToasts(page: Page) {
  const toasts = page.locator('#feedback-toasts .feedback-toast');
  await expect(toasts.first()).toBeVisible();
  while ((await toasts.count()) > 0) {
    await toasts
      .first()
      .getByRole('button', { name: /^Dismiss/ })
      .click();
  }
}
