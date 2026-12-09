import { expect, type Page, type Route } from '@playwright/test';
import { dashboardBody } from './dashboard-body-helper';
import { forgeHealth } from './forge-health-helper';
import { test } from './server-fixture';

// Insights and Settings take their data from the layout's one
// /api/v1/dashboard read (#1801). While the first refresh runs the server answers
// with an empty `firstRefreshDone:false` snapshot, so the pages must follow the
// later answers until one is done. A read that was aborted or hit a 5xx must
// not freeze a page on its empty state; a 4xx is final.

// Every page runs the same layout code for this read, so the full set (the
// abort and the 401 too) runs on Insights. Settings has its
// own effect that follows the layout's answers, so it keeps the two cases that
// effect decides: following a not-done snapshot until a done one, and recovering
// from a 500. Settings' 401 and the Repositories later-poll case
// are at the end.
const PAGES = [
  {
    name: 'Insights',
    url: '/insights.html',
    shows: '#insights-tracked',
    text: '3 repositories tracked',
    empty: '0 repositories tracked',
    redirects: true,
    full: true,
  },
  {
    name: 'Settings',
    url: '/settings.html#repositories',
    shows: '#repositories-rows',
    text: 'alrayyes/held',
    empty: undefined,
    redirects: false,
    full: false,
  },
];

const isRead = (url: string) => new URL(url).pathname === '/api/v1/dashboard';

const REPOS = [
  { forge: 'github', fullName: 'alrayyes/held', hasWebhook: true },
  { forge: 'github', fullName: 'alrayyes/other', hasWebhook: false },
];

const body = (done: boolean, full: boolean) =>
  dashboardBody({
    readIntervalSeconds: 2,
    firstRefreshDone: done,
    forges: full ? [forgeHealth('github', { repoCount: 3 })] : [],
    repos: full ? REPOS : [],
    pullRequests: [],
    issues: [],
  });

type Step = 'hold' | number | ReturnType<typeof body>;

// Answers the nth /api/v1/dashboard request with the nth step (the last repeats):
// 'hold' never answers, a number is an HTTP status, an object is a 200 body.
async function script(page: Page, steps: Step[]) {
  const seen = { started: 0, open: 0, max: 0 };
  await page.route('**/api/v1/dashboard/stream*', (r: Route) => r.abort());
  await page.route('**/api/v1/dashboard*', (route: Route) => {
    if (!isRead(route.request().url())) return route.fallback();
    const step = steps[Math.min(seen.started, steps.length - 1)];
    seen.started += 1;
    seen.open += 1;
    seen.max = Math.max(seen.max, seen.open);
    if (step === 'hold') {
      // Never answers; the layout's abort ends it.
      page.once('requestfailed', () => {
        seen.open -= 1;
      });
      return;
    }
    seen.open -= 1;
    if (typeof step === 'number')
      return route.fulfill({ status: step, body: '{}' });
    return route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify(step),
    });
  });
  return seen;
}

// The session is real and only the read is refused, so the server would send
// the login page straight back. This keeps the browser on it.
async function holdLoginPage(page: Page) {
  await page.route(
    (url) => url.pathname === '/login.html',
    (route) =>
      route.fulfill({ contentType: 'text/html', body: '<h1>Sign in</h1>' }),
  );
}

async function freezeClock(page: Page) {
  const now = Date.now();
  await page.clock.install({ time: now });
  await page.clock.pauseAt(now + 1000);
}

// Moves the page's clock, a second at a time so each read's answer lands
// between steps.
async function advance(page: Page, seconds: number) {
  for (let i = 0; i < seconds; i++) {
    await page.clock.runFor(1000);
    await page.evaluate(() => new Promise((r) => queueMicrotask(r as never)));
  }
}

for (const { name, url, shows, text, empty, redirects, full } of PAGES) {
  test.describe(`${name}: the layout's dashboard read (#1801)`, () => {
    test('follows the answers of a first refresh until one is done', async ({
      page,
    }) => {
      await freezeClock(page);
      const seen = await script(page, [body(false, false), body(true, true)]);
      await page.goto(url);
      await expect.poll(() => seen.started).toBe(1);
      if (empty) await expect(page.getByText(text)).toHaveCount(0);
      await advance(page, 4);
      await expect(page.locator(shows)).toContainText(text);
      expect(seen.max).toBe(1);
    });

    // The abort and the 401 belong to the layout, so Insights alone proves them.
    if (full)
      test('a read that hit the 20 s abort leaves the page waiting for the next answer', async ({
        page,
      }) => {
        await freezeClock(page);
        const seen = await script(page, ['hold', body(true, true)]);
        await page.goto(url);
        await expect.poll(() => seen.started).toBe(1);
        await advance(page, 55);
        await expect(page.locator(shows)).toContainText(text);
        expect(seen.max).toBe(1);
      });

    test('a 500 does not freeze the page, the next answer fills it', async ({
      page,
    }) => {
      await freezeClock(page);
      const seen = await script(page, [500, body(true, true)]);
      await page.goto(url);
      await expect.poll(() => seen.started).toBe(1);
      await advance(page, 35);
      await expect(page.locator(shows)).toContainText(text);
      expect(seen.max).toBe(1);
    });

    if (full)
      test(`a 401 ${redirects ? 'sends the page to the login page, once' : 'leaves the page where it is'}`, async ({
        page,
      }) => {
        const logins: string[] = [];
        page.on('request', (req) => {
          if (new URL(req.url()).pathname === '/login.html')
            logins.push(req.url());
        });
        await script(page, [401]);
        await holdLoginPage(page);
        await page.goto(url);
        if (redirects) await expect.poll(() => logins.length).toBe(1);
        else await page.waitForTimeout(1500);
        await page.waitForTimeout(500);
        expect(logins.length).toBe(redirects ? 1 : 0);
      });
  });
}

test('Settings: a 401 leaves the page where it is', async ({ page }) => {
  const logins: string[] = [];
  page.on('request', (req) => {
    if (new URL(req.url()).pathname === '/login.html') logins.push(req.url());
  });
  await script(page, [401]);
  await page.goto('/settings.html');
  await page.waitForTimeout(2000);
  expect(logins.length).toBe(0);
});

test('Repositories: after a done answer a later poll updates the rows and keeps the persons change', async ({
  page,
}) => {
  await freezeClock(page);
  await page.route('**/api/v1/repos/ignore', (r) => r.fulfill({ status: 204 }));
  // The server's later answer carries the change the person made.
  const later = dashboardBody({
    readIntervalSeconds: 2,
    firstRefreshDone: true,
    forges: [forgeHealth('github', { repoCount: 3 })],
    repos: [
      { ...REPOS[0], ignored: true, ignoredPRs: true, ignoredIssues: true },
      REPOS[1],
      { forge: 'github', fullName: 'alrayyes/added', hasWebhook: true },
    ],
    pullRequests: [],
    issues: [],
  });
  const seen = await script(page, [body(true, true), later]);
  await page.goto('/settings.html#repositories');
  await expect(page.locator('#repositories-rows tr')).toHaveCount(2);
  await page
    .locator('#repositories-rows tr')
    .first()
    .getByRole('combobox', { name: 'Ignore alrayyes/held' })
    .selectOption('both');
  await expect(page.locator('#repositories-rows tr')).toHaveCount(2);
  const before = seen.started;
  await advance(page, 5);
  await expect.poll(() => seen.started).toBeGreaterThan(before);
  await expect(page.locator('#repositories-rows tr')).toHaveCount(3);
  await expect(
    page.locator('#repositories-rows tr', { hasText: 'alrayyes/held' }),
  ).toContainText('Ignored: pull requests and issues');
});
