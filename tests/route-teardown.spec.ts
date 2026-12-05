import { expect, test } from './server-fixture';

// Every spec's context answers GET /api/v1/setup (fixtures.ts). A page that
// calls `unrouteAll` while one of those requests is in flight removes its own
// interceptor, Playwright falls the request back to the next handler on the
// server, and the fixture's answer then reaches a route that is already
// handled: "Route is already handled" (#5932). Read from Playwright 1.65.1's
// Route.removeHandler and confirmed by a control: the same loop without the
// `unrouteAll` passes.
//
// The first check relies on Playwright failing the test when a route handler
// throws. The second does not: every request that was in flight still gets an
// answer.

const settingsRoute = (url: URL) => url.pathname === '/api/v1/settings';

type Pending = { pending: Promise<number>[] };

test('a setup request in flight when the page unroutes is not an error', async ({
  page,
}) => {
  await page.route(settingsRoute, (route) => route.continue());
  // A page of JSON: the app's own pages would navigate away to /setup as soon as
  // a real answer said no forge is linked, and end the evaluate below.
  await page.goto('/api/v1/setup');

  for (let round = 0; round < 5; round++) {
    await page.evaluate(() => {
      (window as unknown as Pending).pending = Array.from({ length: 20 }, () =>
        fetch('/api/v1/setup').then((res) => res.status),
      );
    });
    await page.unrouteAll({ behavior: 'wait' });
    const statuses = await page.evaluate(() =>
      Promise.all((window as unknown as Pending).pending),
    );
    expect(statuses).toHaveLength(20);
    await page.route(settingsRoute, (route) => route.continue());
  }

  await page.unrouteAll({ behavior: 'wait' });
});
