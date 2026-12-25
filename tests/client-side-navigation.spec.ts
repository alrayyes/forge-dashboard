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
  const reads = { dashboard: 0, stream: 0, session: 0 };
  const answer = (route: Route) => {
    reads.dashboard++;
    return route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify(snapshot()),
    });
  };
  await page.route('**/api/v1/dashboard/stream*', (r) => {
    reads.stream++;
    return r.abort();
  });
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
// Settings is a row of the account menu, not a link in the bar (#8491).
async function follow(page: Page, href: string) {
  if (href !== '/settings.html') return header(page, href).click();
  await page.locator('#account-button').click();
  await page.locator(`.account-panel a[href="${href}"]`).click();
}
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
    // Releases has the fourth tab on the phone bar (#7380).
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

  test('every page is reached by a click without a reload, in the same layout', async ({
    page,
  }) => {
    await serve(page);
    // The footer links the changelog only for a released build.
    await page.route('**/api/version', (r) =>
      r.fulfill({ json: { version: '1.2.3', apiVersion: 'v1' } }),
    );
    await page.goto('/');
    await expect(header(page, '/pull-requests.html')).toBeVisible();
    const layout = await page.locator('header .app-nav').elementHandle();
    const docs = documentRequests(page);

    // The header's own links, then the footer's, one click each.
    const links = [
      '/pull-requests.html',
      '/issues.html',
      '/releases.html',
      '/bots.html',
      '/insights.html',
      '/settings.html',
      '/',
      '/changelog.html',
      '/disclaimer.html',
      '/privacy.html',
    ];
    for (const href of links) {
      if (
        href === '/changelog.html' ||
        href === '/disclaimer.html' ||
        href === '/privacy.html'
      ) {
        await page.locator(`footer a[href="${href}"]`).click();
      } else {
        await follow(page, href);
      }
      await expect(page).toHaveURL(
        new RegExp(`${href === '/' ? '/$' : href.replace('.', '\\.') + '$'}`),
      );
      expect(await layout?.evaluate((el) => el.isConnected)).toBe(true);
    }
    expect(docs).toEqual([]);
  });

  test('an anchor link inside a page starts nothing over: no read, no session check', async ({
    page,
  }) => {
    const reads = await serve(page);
    await page.goto('/settings.html');
    await expect(page.locator('#account-button')).toHaveClass(/current/);
    const anchors = page.locator('a[href^="#"]');
    await expect(anchors.first()).toBeVisible();
    // Let the reads the page load started finish.
    await expect.poll(() => reads.dashboard).toBeGreaterThan(0);
    await page.waitForLoadState('networkidle');
    const before = { ...reads };

    const last = anchors.last();
    const hash = (await last.getAttribute('href')) ?? '';
    await last.click();
    await expect(page).toHaveURL(new RegExp(`${hash}$`));
    // A round trip, so anything the move started has been sent by now.
    await page.evaluate(() => fetch('/api/version').then((r) => r.text()));
    await page.evaluate(() => fetch('/api/version').then((r) => r.text()));
    expect(reads).toEqual(before);

    // The link to the page already open is a navigation to the same path.
    await follow(page, '/settings.html');
    await page.evaluate(() => fetch('/api/version').then((r) => r.text()));
    await page.evaluate(() => fetch('/api/version').then((r) => r.text()));
    expect(reads).toEqual(before);
  });

  // The reads a page makes by itself, one count per stretch of its own clock.
  // A poll is timed from the answer to the last one, so each stretch ends
  // with a round trip: by then the answer to what the stretch started is in
  // and the next timer is set. Counted, never timed.
  async function readsPerStretch(page: Page, reads: Record<string, number>) {
    const seen: number[] = [];
    await page.clock.runFor(2_000);
    for (let i = 0; i < 4; i++) {
      const before = reads.dashboard + reads.stream;
      await page.clock.runFor(31_000);
      await page.evaluate(() => fetch('/api/version').then((r) => r.text()));
      await page.evaluate(() => fetch('/api/version').then((r) => r.text()));
      seen.push(reads.dashboard + reads.stream - before);
    }
    return seen;
  }

  const moves: [string, string[]][] = [
    ['/issues.html', ['/bots.html', '/issues.html']],
    ['/insights.html', ['/settings.html', '/insights.html']],
  ];
  for (const [target, via] of moves) {
    test(`after moving between pages ${target} reads as often as when it was opened directly`, async ({
      page,
      context,
    }) => {
      // The same page opened directly is the measure of one page's own reads.
      await page.clock.install();
      const direct = await serve(page);
      await page.goto(target);
      await expect(header(page, '/')).toBeVisible();
      const expected = await readsPerStretch(page, direct);

      const moved = await context.newPage();
      await moved.clock.install();
      const reads = await serve(moved);
      await moved.goto('/pull-requests.html');
      await expect(header(moved, '/')).toBeVisible();
      for (const href of via) {
        await follow(moved, href);
        await expect(moved).toHaveURL(
          new RegExp(`${href.replace('.', '\\.')}$`),
        );
      }
      const got = await readsPerStretch(moved, reads);

      // The page still reads, as often as one opened directly, and never
      // twice in one stretch: that is a second poll beside the first.
      const total = (xs: number[]) => xs.reduce((a, b) => a + b, 0);
      expect(total(expected)).toBeGreaterThanOrEqual(1);
      expect(total(got)).toBeGreaterThanOrEqual(1);
      expect(Math.max(...expected)).toBeLessThanOrEqual(1);
      expect(Math.max(...got)).toBeLessThanOrEqual(1);
    });
  }
});

test.describe('client-side navigation and the session', () => {
  const HINT_KEY = 'forge-dashboard.nav-counts';

  test('the pills keep their numbers across clicks, and a session that ended forgets them', async ({
    page,
  }) => {
    await serve(page);
    await page.goto('/pull-requests.html');
    const pulls = header(page, '/pull-requests.html');
    await expect(pulls).toContainText('1');

    for (const href of ['/settings.html', '/insights.html']) {
      await follow(page, href);
      await expect(page).toHaveURL(new RegExp(`${href.replace('.', '\\.')}$`));
      await expect(pulls).toContainText('1');
      await expect(page.locator('header .nav-pending')).toHaveCount(0);
    }
    expect(
      await page.evaluate((k) => sessionStorage.getItem(k), HINT_KEY),
    ).not.toBeNull();

    await page.context().clearCookies();
    await page.clock.install();
    await page.clock.runFor(60_000);
    await header(page, '/pull-requests.html').click();
    await expect(page).toHaveURL(/\/login\.html/);
    expect(
      await page.evaluate((k) => sessionStorage.getItem(k), HINT_KEY),
    ).toBeNull();
  });

  test('clicks in quick succession ask for the session once, a later one asks again', async ({
    page,
  }) => {
    await page.clock.install();
    const reads = await serve(page);
    await page.goto('/disclaimer.html');
    await expect(header(page, '/pull-requests.html')).toBeVisible();
    await expect.poll(() => reads.session).toBe(1);

    for (const href of ['/insights.html', '/settings.html', '/releases.html']) {
      await follow(page, href);
      await expect(page).toHaveURL(new RegExp(`${href.replace('.', '\\.')}$`));
    }
    await page.evaluate(() => fetch('/api/version').then((r) => r.text()));
    expect(reads.session).toBe(1);

    await page.clock.runFor(60_000);
    await header(page, '/insights.html').click();
    await expect.poll(() => reads.session).toBe(2);
  });

  test('a click after the session ended lands on sign-in', async ({ page }) => {
    await page.clock.install();
    await serve(page);
    await page.goto('/disclaimer.html');
    await expect(header(page, '/pull-requests.html')).toBeVisible();

    // The server no longer knows this session, and the last answer is old.
    await page.context().clearCookies();
    await page.clock.runFor(60_000);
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

    // Signed out the header carries the brand alone, and its link is a
    // non-public route.
    await page.locator('header .brand').click();
    await expect(page).toHaveURL(/\/login\.html/);
  });
});
