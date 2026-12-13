import type { Page } from '@playwright/test';

// The pipeline dialog hides skipped checks and folds the passed ones while a
// run isn't done (#6668). A spec about something else, which counts or reads
// every row, calls this before it loads the page: skipped is on from the
// start, and a folded Passed group is opened as it appears.
const registered = new WeakSet<Page>();

export async function showEveryCheck(page: Page): Promise<void> {
  // Once a page: a second observer would click the group shut again.
  if (registered.has(page)) return;
  registered.add(page);
  await page.addInitScript(() => {
    sessionStorage.setItem('forge-dashboard:show-skipped-checks', '1');
    new MutationObserver(() => {
      document
        .querySelector<HTMLElement>(
          '.pipeline-group-toggle[aria-expanded="false"]',
        )
        ?.click();
    }).observe(document, { childList: true, subtree: true });
  });
}
