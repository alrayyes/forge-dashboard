import AxeBuilder from '@axe-core/playwright';
import { expect, type Page, type Route } from '@playwright/test';
import { countFields, navCountsFor } from './nav-counts-helper';
import { fullDashboard } from './server-fields-helper';
import { test } from './server-fixture';

// A click on a header or tab link swaps only the page inside the layout. The
// links keep their .html addresses, because the server only serves those, and
// a universal reroute hook maps each one to its route for the client router.
// A reload or a deep link still gets the static file.

function makePR(number: number, kind: string) {
  return {
    forge: 'github',
    repo: 'alrayyes/forge-dashboard',
    number,
    title: `Pull request ${number}`,
    url: `https://example.com/${number}`,
    author: 'ryankes',
    draft: false,
    ci: 'success',
    labels: [],
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
    mergeStatus: 'mergeable',
    behind: false,
    kind,
  };
}

const PULLS = [
  makePR(1, 'regular'),
  makePR(2, 'release'),
  makePR(3, 'dependency'),
];

function snapshot() {
  return {
    ...fullDashboard(PULLS),
    openIssueCount: 2,
    ...countFields(navCountsFor(PULLS, 2)),
  };
}

// Counts every read the layout and the pages make, and answers them all.
async function serve(page: Page) {
  const reads = { dashboard: 0, session: 0 };
  const answer = (route: Route) => {
    if (route.request().url().includes('/stream')) return route.abort();
    reads.dashboard++;
    return route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify(snapshot()),
    });
  };
  await page.route('**/api/v1/dashboard/stream*', (r) => r.abort());
  await page.route('**/api/v1/dashboard', answer);
  await page.route('**/api/v1/dashboard?*', answer);
  await page.route('**/api/v1/dashboard/refresh*', answer);
  page.on('request', (req) => {
    if (new URL(req.url()).pathname === '/api/v1/auth/session') reads.session++;
  });
  return reads;
}

const header = (page: Page, href: string) =>
  page.locator(`header .app-nav a[href="${href}"]`);
const documentRequests = (page: Page) => {
  const seen: string[] = [];
  page.on('request', (req) => {
    if (req.resourceType() === 'document')
      seen.push(new URL(req.url()).pathname);
  });
  return seen;
};

test.describe('client-side navigation', () => {
  test('a click swaps the page and keeps the layout: no reload, same pills element', async ({
    page,
  }) => {
    await serve(page);
    await page.goto('/pull-requests.html');
    await expect(page).toHaveTitle('Pull requests — Forge Board');
    await expect(header(page, '/')).toBeVisible();

    await page.evaluate(() => {
      (window as unknown as { __kept: string }).__kept = 'same document';
    });
    const pills = await page.locator('header .app-nav').elementHandle();
    const docs = documentRequests(page);

    await header(page, '/').click();
    await expect(page).toHaveURL(/\/$/);
    await expect(page).toHaveTitle('Main branches — Forge Board');
    await page.getByRole('link', { name: 'Disclaimer' }).first().click();
    await expect(page).toHaveURL(/\/disclaimer\.html$/);
    await expect(page).toHaveTitle('Disclaimer — Forge Board');

    expect(
      await page.evaluate(
        () => (window as unknown as { __kept?: string }).__kept,
      ),
    ).toBe('same document');
    expect(await pills?.evaluate((el) => el.isConnected)).toBe(true);
    expect(docs).toEqual([]);

    await page.goBack();
    await expect(page).toHaveURL(/\/$/);
    await expect(page).toHaveTitle('Main branches — Forge Board');
    await page.goBack();
    await expect(page).toHaveURL(/\/pull-requests\.html$/);
    await expect(page).toHaveTitle('Pull requests — Forge Board');
    await page.goForward();
    await expect(page).toHaveURL(/\/$/);
    expect(
      await page.evaluate(
        () => (window as unknown as { __kept?: string }).__kept,
      ),
    ).toBe('same document');
    expect(docs).toEqual([]);
  });

  test('aria-current follows the click, on the header and on the tab bar', async ({
    page,
  }) => {
    await serve(page);
    await page.goto('/pull-requests.html');
    await expect(header(page, '/pull-requests.html')).toHaveAttribute(
      'aria-current',
      'page',
    );

    await header(page, '/releases.html').click();
    await expect(page).toHaveURL(/\/releases\.html$/);
    await expect(header(page, '/releases.html')).toHaveAttribute(
      'aria-current',
      'page',
    );
    await expect(header(page, '/pull-requests.html')).not.toHaveAttribute(
      'aria-current',
      'page',
    );
    await expect(
      page.locator('.bottom-nav a[href="/releases.html"]'),
    ).toHaveAttribute('aria-current', 'page');
  });

  test('the page change is announced and axe finds nothing on the page reached by a click', async ({
    page,
  }) => {
    await serve(page);
    await page.goto('/pull-requests.html');
    await header(page, '/insights.html').click();
    await expect(page).toHaveURL(/\/insights\.html$/);

    // SvelteKit's route announcer reads the new document title.
    await expect(page.locator('#svelte-announcer')).toHaveText(
      'Insights — Forge Board',
    );
    await expect(page.getByRole('heading', { level: 1 }).first()).toBeVisible();
    expect(
      (
        await new AxeBuilder({ page })
          .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
          .analyze()
      ).violations,
    ).toEqual([]);
  });

  test('a new page starts at the top', async ({ page }) => {
    await serve(page);
    await page.goto('/disclaimer.html');
    await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight));
    await page.getByRole('link', { name: 'Privacy' }).first().click();
    await expect(page).toHaveURL(/\/privacy\.html$/);
    await expect.poll(() => page.evaluate(() => window.scrollY)).toBe(0);
  });

  for (const path of [
    '/',
    '/index.html',
    '/pull-requests.html',
    '/issues.html',
    '/releases.html',
    '/bots.html',
    '/insights.html',
    '/settings.html',
    '/changelog.html',
    '/disclaimer.html',
    '/privacy.html',
  ]) {
    test(`a deep link and a reload of ${path} still load the page`, async ({
      page,
    }) => {
      await serve(page);
      const response = await page.goto(path);
      expect(response?.ok()).toBe(true);
      const heading = page.getByRole('heading', { level: 1 }).first();
      await expect(heading).toBeVisible();
      const text = (await heading.textContent()) ?? '';
      await page.reload();
      await expect(heading).toBeVisible();
      await expect(heading).toHaveText(text);
    });
  }

  test('no poll or stream is doubled by several navigations', async ({
    page,
  }) => {
    await page.clock.install();
    const reads = await serve(page);
    await page.goto('/disclaimer.html');
    await expect(header(page, '/pull-requests.html')).toBeVisible();

    // Five page changes among the pages that poll for the pills.
    for (const href of [
      '/insights.html',
      '/settings.html',
      '/disclaimer.html',
      '/insights.html',
      '/settings.html',
    ]) {
      await header(page, href === '/disclaimer.html' ? '/' : href).click();
      await page.waitForLoadState();
    }
    // Wait for the reads the changes themselves started to finish.
    await page.clock.runFor(1_000);
    const before = reads.dashboard;
    await page.clock.runFor(190_000);
    // Three or four polls in 190 s, not a set more for each page visited.
    expect(reads.dashboard - before).toBeLessThanOrEqual(5);
    expect(reads.dashboard - before).toBeGreaterThanOrEqual(2);
  });

  test('a page left behind stops reading: the Branches page does not keep polling', async ({
    page,
  }) => {
    await page.clock.install();
    const reads = await serve(page);
    await page.goto('/');
    await expect(header(page, '/pull-requests.html')).toBeVisible();
    await header(page, '/pull-requests.html').click();
    await expect(page).toHaveURL(/\/pull-requests\.html$/);
    await header(page, '/releases.html').click();
    await expect(page).toHaveURL(/\/releases\.html$/);
    await page.clock.runFor(1_000);
    const before = reads.dashboard;
    await page.clock.runFor(125_000);
    // One page's own poll, not one per page visited.
    expect(reads.dashboard - before).toBeLessThanOrEqual(5);
  });
});

test.describe('client-side navigation and the session', () => {
  test('a click after the session ended lands on sign-in', async ({ page }) => {
    await serve(page);
    await page.goto('/disclaimer.html');
    await expect(header(page, '/pull-requests.html')).toBeVisible();

    // The server no longer knows this session.
    await page.context().clearCookies();
    await header(page, '/pull-requests.html').click();
    await expect(page).toHaveURL(/\/login\.html/);
  });

  test('a visitor with no session can click between the public pages and is sent away from the rest', async ({
    page,
    context,
  }) => {
    await context.clearCookies();
    await page.goto('/disclaimer.html');
    await page.getByRole('link', { name: 'Privacy' }).first().click();
    await expect(page).toHaveURL(/\/privacy\.html$/);
    await expect(page).toHaveTitle('Privacy — Forge Board');

    await header(page, '/').click();
    await expect(page).toHaveURL(/\/login\.html/);
  });
});
