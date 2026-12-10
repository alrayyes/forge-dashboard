import { expect, type Page } from '@playwright/test';

// A failure's error toast carries the reason beside the row's own line. A
// test that is about the toast gone dismisses the toasts first.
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
