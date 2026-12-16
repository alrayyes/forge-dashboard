import { expect, type Page } from '@playwright/test';

// Closing a dialog takes the browser two steps: it drops `open` and hands
// focus back to whatever had it before, then it fires `close`, which is where
// the dashboard moves focus to its own target. A focus check between the two
// sees the browser's answer, not ours (#4351 review), so wait for no open
// dialog and then for a turn of the page's event loop.
export async function closeAndSettle(page: Page) {
  // The last click leaves the pointer where the next dialog draws a reaction
  // chip. Chromium then sends that chip a mouseenter after layout, at a time
  // the test doesn't control, and a shown reaction list takes the first
  // Escape (WCAG 1.4.13) before the dialog sees it (#7557, #7585). Park the
  // pointer off the dialog first, so no list can be up.
  await page.mouse.move(0, 0);
  await page.keyboard.press('Escape');
  await expect(page.locator('dialog[open]')).toHaveCount(0);
  await page.evaluate(
    () => new Promise<void>((resolve) => setTimeout(resolve, 0)),
  );
}
