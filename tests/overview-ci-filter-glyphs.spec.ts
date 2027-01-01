import { expect } from '@playwright/test';
import { test } from './server-fixture';

// syncQuickPills sets aria-checked on load, so a page that is read before its
// script runs, or whose script fails, is the only place a dropped initial
// attribute shows (#4246). The served markup is read from the server, not the
// live DOM. It stays end to end because a change under web/ builds the page and
// runs this, but not the Go tests that read the built files. The rest of the CI
// filter's checks are in web/src/routes/(app)/pull-requests/dashboard-ci-filter-pills.component.ts.

test('every CI filter pill ships with aria-checked, before any script runs', {
  tag: '@smoke',
}, async ({ page }) => {
  const response = await page.request.get('/pull-requests.html');
  expect(response.ok()).toBe(true);
  const html = await response.text();
  const pills = html.match(/<button\b[^>]*\bci-filter-pill\b[^>]*>/g) ?? [];
  // Six states, in the bar and again in the phone sheet.
  expect(pills.length).toBe(12);
  for (const pill of pills) {
    expect(pill).toMatch(/\baria-checked="false"/);
  }
});
