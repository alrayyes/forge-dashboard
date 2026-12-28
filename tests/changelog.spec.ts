import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import AxeBuilder from '@axe-core/playwright';
import { expect, type Page } from '@playwright/test';
import { test } from './server-fixture';

// #813: the page is built from CHANGELOG.md, turned into one same-origin
// JSON file at build time. It makes no request to GitHub or anyone else.
const CHANGELOG = readFileSync(join(__dirname, '..', 'CHANGELOG.md'), 'utf8');
const CHANGELOG_VERSIONS = [
  ...CHANGELOG.matchAll(/^## \[?(\d+\.\d+\.\d+[^\]\s)]*)/gm),
].map((m) => m[1]);

async function waitForReleasesToSettle(page: Page) {
  await Promise.race([
    page.waitForSelector('.release', { timeout: 15000 }),
    page.waitForSelector('#status.error', { timeout: 15000 }),
  ]);
}

// #1135: the page shows the newest releases and reveals older ones on
// request, so a long history doesn't put thousands of elements on the page.
async function showAllReleases(page: Page) {
  const more = page.getByRole('button', { name: /older releases/i });
  while (await more.isVisible()) await more.click();
}

// The Markdown renderer is a lazy chunk with a hashed name, so it is found by
// the markdown-it token name it carries. This is the one place that knows it.
const RENDERER_MARKER = 'blockquote_open';
// Aborts the renderer chunk.
async function abortRendererChunk(page: Page) {
  await page.route('**/_app/immutable/**/*.js', async (route) => {
    try {
      const response = await route.fetch();
      if ((await response.text()).includes(RENDERER_MARKER)) {
        return await route.abort();
      }
      return await route.fulfill({ response });
    } catch {
      // The page closed while the chunk was in flight.
    }
  });
}

// What needs the real server or build. How the notes are drawn is in
// web/src/lib/changelog-page.component.ts (#5931).
test.describe('release history page', () => {
  // The newest entry is the running version, so the page and its data need a
  // session like the dashboard does (#4426).
  test('signed out, the page sends you to sign in and the data is refused', async ({
    page,
    context,
  }) => {
    await context.clearCookies();
    await page.goto('/changelog.html');
    await expect(page).toHaveURL(/\/login\.html\?next=%2Fchangelog\.html$/);

    for (const file of ['/changelog.json', '/changelog-older.json']) {
      const data = await page.request.get(file, { maxRedirects: 0 });
      expect(data.status()).toBe(302);
      expect(await data.text()).not.toContain('version');
    }
  });

  test('signed in, the page and its data load', async ({ page }) => {
    await page.goto('/changelog.html');
    await expect(page).toHaveURL(/\/changelog\.html$/);
    await expect(page.locator('.changelog-header h1')).toHaveText(
      'Release history',
    );
    expect((await page.request.get('/changelog.json')).status()).toBe(200);
  });

  test('makes no request to GitHub and reads one same-origin JSON file', async ({
    page,
    baseURL,
  }) => {
    const hosts = new Set<string>();
    const urls: string[] = [];
    page.on('request', (r) => {
      const url = new URL(r.url());
      if (url.protocol.startsWith('http')) {
        hosts.add(url.host);
        urls.push(r.url());
      }
    });
    await page.goto('/changelog.html');
    await waitForReleasesToSettle(page);
    await expect(page.locator('.release').first()).toBeVisible();

    // The site-wide font stylesheet is the layout's own, not this page's.
    expect([...hosts].filter((h) => /github/i.test(h))).toEqual([]);
    const changelog = urls.find((u) => u.endsWith('/changelog.json'));
    expect(changelog).toBeDefined();
    expect(new URL(changelog ?? '').host).toBe(new URL(baseURL ?? '').host);
  });

  test('lists every release in CHANGELOG.md, newest first, with its notes', async ({
    page,
  }) => {
    expect(CHANGELOG_VERSIONS.length).toBeGreaterThan(0);
    await page.goto('/changelog.html');
    await waitForReleasesToSettle(page);
    await showAllReleases(page);

    await expect(page.locator('.release')).toHaveCount(
      CHANGELOG_VERSIONS.length,
    );
    const titles = await page.locator('.release h2').allInnerTexts();
    // The title link carries a screen-reader-only hint after the version.
    expect(titles.map((t) => t.trim().split(/\s/)[0])).toEqual(
      CHANGELOG_VERSIONS.map((v) => `v${v}`),
    );
    const first = page.locator('.release').first();
    await expect(first.locator('.release-date')).not.toHaveText('');
    await expect(first.locator('.release-notes li').first()).toBeVisible();
  });

  test('keeps the DOM small on load and reveals older releases on request', async ({
    page,
  }) => {
    // Needs more releases than one page holds, or there is nothing to page.
    expect(CHANGELOG_VERSIONS.length).toBeGreaterThan(20);
    await page.goto('/changelog.html');
    await waitForReleasesToSettle(page);

    const results = await new AxeBuilder({ page })
      .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
      .analyze();
    expect(results.violations).toEqual([]);

    const elements = await page.evaluate(
      () => document.querySelectorAll('*').length,
    );
    expect(elements).toBeLessThan(1500);
    const shown = await page.locator('.release').count();
    expect(shown).toBeLessThan(CHANGELOG_VERSIONS.length);

    const more = page.getByRole('button', { name: /older releases/i });
    await expect(more).toBeVisible();
    await more.click();
    await expect
      .poll(() => page.locator('.release').count())
      .toBeGreaterThan(shown);
    await showAllReleases(page);
    await expect(more).toBeHidden();
    await expect(page.locator('.release')).toHaveCount(
      CHANGELOG_VERSIONS.length,
    );
  });

  // The Markdown renderer is a lazy chunk. If it never arrives, the notes
  // still read as text instead of an empty card.
  test('shows the notes as plain text when the renderer chunk is aborted', async ({
    page,
  }) => {
    await page.route('**/changelog.json', (route) =>
      route.fulfill({
        contentType: 'application/json',
        body: JSON.stringify({
          releases: [
            {
              version: '9.9.9',
              date: '2026-10-05',
              url: 'https://example.com',
              notes: '### Features\n* **web:** a plain note',
            },
          ],
        }),
      }),
    );
    await abortRendererChunk(page);
    const aborted = page.waitForEvent('requestfailed', (r) =>
      r.url().includes('/_app/immutable/'),
    );
    await page.goto('/changelog.html');
    await waitForReleasesToSettle(page);
    await aborted;

    const notesBox = page.locator('.release-notes');
    await expect(notesBox).toContainText('* **web:** a plain note');
    await expect(notesBox.locator('strong')).toHaveCount(0);
  });

  test.describe('signed in', () => {
    // #786: the footer's version is the way in to this page. CI builds a dev
    // binary (plain text, no link), so a released version is mocked.
    test('the footer version links here from other pages, and stays a link marked current on this one', async ({
      page,
    }) => {
      await page.route('**/api/version', (route) =>
        route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({ version: '1.2.3' }),
        }),
      );
      await page.goto('/pull-requests.html');

      const versionLink = page.locator('#footer-version a', {
        hasText: 'v1.2.3',
      });
      await expect(versionLink).toHaveAttribute('href', '/changelog.html');
      await versionLink.click();
      await expect(page).toHaveURL(/\/changelog\.html$/);

      // The owner decided (#1679) the link stays on its own page, marked
      // current, instead of turning into plain text.
      await expect(versionLink).toHaveAttribute('aria-current', 'page');
      await expect(page.locator('#footer-version')).not.toContainText(
        'Release history',
      );
    });
  });

  test('has no axe-core violations and no horizontal scroll at phone width', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto('/changelog.html');
    await waitForReleasesToSettle(page);

    const results = await new AxeBuilder({ page })
      .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
      .analyze();
    expect(results.violations).toEqual([]);

    const scrollWidth = await page.evaluate(
      () => document.documentElement.scrollWidth,
    );
    const clientWidth = await page.evaluate(
      () => document.documentElement.clientWidth,
    );
    expect(scrollWidth).toBeLessThanOrEqual(clientWidth);
  });
});
