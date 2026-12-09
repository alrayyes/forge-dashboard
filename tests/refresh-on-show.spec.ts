import AxeBuilder from '@axe-core/playwright';
import { expect, type Page, type Route } from '@playwright/test';
import { fullDashboard } from './server-fields-helper';
import { test } from './server-fixture';

// A tab shown again reads at once, so what it shows is current, and an open
// Hidden list follows the server (#6434). The stream is off, so only a read
// the page makes itself can change what it shows.

const WCAG = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'];

const pr = (number: number) => ({
  forge: 'github',
  repo: 'alrayyes/forge-dashboard',
  number,
  title: `Pull request ${number}`,
  url: `https://example.com/${number}`,
  author: 'claude',
  draft: false,
  ci: 'success',
  labels: [],
  createdAt: new Date().toISOString(),
  updatedAt: new Date(Date.now() - (100 - number) * 1000).toISOString(),
  mergeStatus: 'mergeable',
  behind: false,
  kind: 'regular',
});

async function open(page: Page) {
  const server = { reads: 0, hidden: [1] };
  await page.route('**/api/v1/dashboard/stream*', (r: Route) => r.abort());
  await page.route('**/api/v1/dashboard*', (route: Route) => {
    const url = new URL(route.request().url());
    if (url.pathname !== '/api/v1/dashboard') return route.fallback();
    server.reads++;
    const all = url.searchParams.get('includeHidden') === 'true';
    const rows = [pr(3), pr(2), pr(1)]
      .filter((p) => all || !server.hidden.includes(p.number))
      .map((p) => ({
        ...p,
        ...(server.hidden.includes(p.number) ? { hidden: true } : {}),
      }));
    return route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        ...fullDashboard(rows),
        hiddenPullRequests: server.hidden.length,
      }),
    });
  });
  await page.goto('/pull-requests.html');
  await expect(page.locator('#pr-rows .row')).toHaveCount(2);
  return server;
}

const showAgain = (page: Page) =>
  page.evaluate(() => {
    // The tab was hidden, and is now visible again.
    Object.defineProperty(document, 'hidden', {
      configurable: true,
      value: false,
    });
    document.dispatchEvent(new Event('visibilitychange'));
  });

for (const [label, width, height] of [
  ['phone', 390, 844],
  ['tablet', 768, 1024],
  ['desktop', 1280, 800],
] as const) {
  test.describe(`a tab shown again, ${label}`, () => {
    test.beforeEach(async ({ page }) => {
      await page.setViewportSize({ width, height });
    });

    test('the list page reads at once', async ({ page }) => {
      const server = await open(page);
      const before = server.reads;

      await showAgain(page);

      await expect.poll(() => server.reads).toBeGreaterThan(before);
    });

    test('an open Hidden list follows a change made elsewhere', async ({
      page,
    }) => {
      const server = await open(page);
      await page.locator('#hidden-prs-toggle').click();
      const items = page.locator('#hidden-prs-list .row');
      await expect(items).toHaveCount(1);

      server.hidden.push(2);
      await showAgain(page);

      await expect(items).toHaveCount(2);
      const results = await new AxeBuilder({ page }).withTags(WCAG).analyze();
      expect(results.violations).toEqual([]);
    });
  });
}
