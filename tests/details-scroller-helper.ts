import type { Locator, Page } from '@playwright/test';

// What scrolls the pull request dialog's description: the one scroll area of
// the phone sheet (under 761px wide, or under 501px tall), else the body.
// Keep the cut in step with PullRequestDetailsDialog.svelte.
function scrollerOf(page: Page, dialog: Locator): Locator {
  const size = page.viewportSize();
  const sheet = size !== null && (size.width <= 760 || size.height <= 500);
  return dialog.locator(sheet ? '.details-scroll' : '.details-body');
}

export { scrollerOf };
