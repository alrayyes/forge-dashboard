import { expect, test } from './server-fixture';

// Every spec's context answers GET /api/v1/setup (fixtures.ts). A spec that
// ends with `page.unrouteAll({ behavior: 'wait' })` switches the page's
// request interception off, and a request the page has in flight at that
// moment is let through by the browser while the fixture's handler is still
// about to answer it. That answer then failed with "Route is already handled"
// (#5932), in whichever spec the setup request happened to land in.

test('a setup request in flight when the page unroutes is not an error', async ({
  page,
}) => {
  await page.route(
    (url) => url.pathname === '/api/v1/settings',
    (route) => route.continue(),
  );
  await page.goto('/settings.html#connections');

  for (let round = 0; round < 5; round++) {
    await page.evaluate(() => {
      for (let n = 0; n < 20; n++) void fetch('/api/v1/setup');
    });
    await page.unrouteAll({ behavior: 'wait' });
    await page.route(
      (url) => url.pathname === '/api/v1/settings',
      (route) => route.continue(),
    );
  }

  await expect(page.locator('body')).toBeVisible();
  await page.unrouteAll({ behavior: 'wait' });
});
