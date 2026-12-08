import { expect, type Route } from '@playwright/test';
import { installFakeStream, pushStream } from './fake-stream-helper';
import { fullDashboard } from './server-fields-helper';
import { test } from './server-fixture';

// #6127: on a phone, a live update that takes away the control holding focus
// must not put the cursor in the title search box, which opens its suggestion
// list over the page. A control only goes when the rows change under it, so
// only a page can show it.

function pr(number: number, repo: string) {
  return {
    forge: 'github',
    repo,
    number,
    title: `Pull request ${number}`,
    url: `https://example.com/${number}`,
    author: 'claude',
    draft: false,
    ci: 'success',
    labels: [],
    createdAt: new Date().toISOString(),
    updatedAt: new Date(Date.now() - number * 1000).toISOString(),
    mergeStatus: 'mergeable',
    allowedActions: [{ action: 'merge' }, { action: 'close' }],
    behind: false,
    kind: 'regular',
  };
}

test.use({ viewport: { width: 390, height: 844 }, hasTouch: true });

test('a control a live update takes away does not hand focus to the search box', async ({
  page,
}) => {
  await installFakeStream(page);
  await page.route('**/api/v1/dashboard', (route: Route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify(
        fullDashboard([pr(1, 'alrayyes/one'), pr(2, 'alrayyes/two')]),
      ),
    }),
  );
  await page.goto('/pull-requests.html');
  await page.locator('#title-filter').fill('Pull request');
  const sort = page.locator('#pr-sort-select');
  await sort.focus();
  await expect(sort).toBeFocused();

  // One title no longer matches, so there is one row left and nothing to sort.
  await pushStream(
    page,
    fullDashboard([
      pr(1, 'alrayyes/one'),
      { ...pr(2, 'alrayyes/two'), title: 'Renamed' },
    ]),
  );

  await expect(sort).toBeHidden();
  await expect(page.locator('#title-filter')).toBeVisible();
  await expect(page.locator('#title-filter')).not.toBeFocused();
  await expect(page.getByRole('button', { name: /^Filters/ })).toBeFocused();
});
