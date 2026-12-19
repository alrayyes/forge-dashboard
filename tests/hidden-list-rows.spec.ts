import AxeBuilder from '@axe-core/playwright';
import { expect, type Locator, type Page, type Route } from '@playwright/test';
import { fullDashboard } from './server-fields-helper';
import { test } from './server-fixture';

// The Hidden list draws each pull request as the Pull requests page does
// (#6483): the same row, so the same structure and styles, with Restore in the
// row's action bar. The server answers the hidden read from what it holds.
// https://github.com/alrayyes/forge-dashboard/issues/6483

function makePR(number: number, overrides: Record<string, unknown> = {}) {
  return {
    forge: 'github',
    repo: 'alrayyes/forge-dashboard',
    number,
    title: `Pull request ${number}`,
    url: `https://example.com/${number}`,
    author: 'claude',
    draft: false,
    ci: 'success',
    labels: [{ name: 'enhancement', color: 'a2eeef' }],
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
    mergeStatus: 'mergeable',
    behind: false,
    kind: 'regular',
    allowedActions: [{ action: 'merge' }, { action: 'close' }],
    ...overrides,
  };
}

// Every API request the page makes, as path and query, from the browser's own
// request events (not from the mocked routes, which see only what they match).
function watchApi(page: Page) {
  const seen: string[] = [];
  page.on('request', (req) => {
    const url = new URL(req.url());
    if (url.pathname.startsWith('/api/')) seen.push(url.pathname + url.search);
  });
  return seen;
}

// The page's own start-up asks and the stream's retries, which can land at any
// time and are not part of what opening the list asks for. Named one by one, so
// that anything else still counts.
const STARTUP = new Set(
  [
    'version',
    'v1/status',
    'v1/presence',
    'v1/setup',
    'v1/auth/session',
    'v1/settings/theme',
    'v1/settings/timezone',
    'v1/settings/filter-state',
    'v1/dashboard/stream',
  ].map((path) => `/api/${path}`),
);

function reads(seen: string[]) {
  return seen.filter((path) => !STARTUP.has(path.split('?')[0]));
}

async function open(page: Page) {
  const seen = watchApi(page);
  const answer = (route: Route) => {
    const url = new URL(route.request().url());
    const all = url.searchParams.get('includeHidden') === 'true';
    const shownOne = makePR(1);
    const hiddenOne = makePR(2, {
      hidden: true,
      hiddenUntil: new Date(Date.now() + 6 * 86_400_000).toISOString(),
    });
    return route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        ...fullDashboard(all ? [shownOne, hiddenOne] : [shownOne]),
        hiddenPullRequests: 1,
      }),
    });
  };
  await page.route('**/api/v1/dashboard/stream*', (r: Route) => r.abort());
  await page.route('**/api/v1/dashboard*', answer);
  await page.route('**/api/v1/dashboard/refresh*', answer);
  await page.goto('/pull-requests.html');
  await expect(page.locator('#pr-rows .row').first()).toBeVisible();
  await page.waitForLoadState('networkidle');
  const before = seen.length;
  await page.getByRole('button', { name: /^Show hidden/ }).click();
  await expect(page.locator('#hidden-prs-panel .row').first()).toBeVisible();
  return { seen, before };
}

const STYLES = [
  'display',
  'rowGap',
  'columnGap',
  'paddingTop',
  'paddingLeft',
  'borderBottomWidth',
  'fontSize',
] as const;

function styleOf(el: Locator, props: readonly string[]) {
  return el.evaluate((node, names) => {
    const css = getComputedStyle(node);
    return names.map((n) => css[n as keyof CSSStyleDeclaration] as string);
  }, props as string[]);
}

for (const width of [390, 768, 1280]) {
  test.describe(`Hidden list at ${width}px`, () => {
    test.use({ viewport: { width, height: 900 } });

    test('a hidden row has the structure and styles of a Pull requests row', async ({
      page,
    }) => {
      await open(page);
      const shown = page.locator('#pr-rows .row').first();
      const hidden = page.locator('#hidden-prs-panel .row').first();
      await expect(hidden).toBeVisible();

      for (const part of [
        ':scope > .repo',
        ':scope > .title-cell',
        ':scope > .row-meta',
        '.title',
        '.label-chip',
        '.repo-name',
      ]) {
        await expect(hidden.locator(part).first()).toBeVisible();
        expect(
          await styleOf(hidden.locator(part).first(), STYLES),
          part,
        ).toEqual(await styleOf(shown.locator(part).first(), STYLES));
      }
      expect(await styleOf(hidden, STYLES)).toEqual(
        await styleOf(shown, STYLES),
      );
    });

    test('Restore is in the row action bar and the chip says when it comes back', async ({
      page,
    }) => {
      await open(page);
      const hidden = page.locator('#hidden-prs-panel .row').first();
      await expect(
        hidden
          .locator('.row-action-bar')
          .getByRole('button', { name: /^Restore/ }),
      ).toBeVisible();
      await expect(hidden).toContainText('Hidden · back in 6 days');
    });

    test('opening the list asks only the server for what it holds', async ({
      page,
    }) => {
      const { seen, before } = await open(page);
      const row = page.locator('#hidden-prs-panel .row').first();
      // What would start a live read on a pull request row.
      await row.hover();
      await row.getByRole('button').first().focus();
      await page.waitForLoadState('networkidle');
      // A late start-up ask, as a loaded machine gives: it must not count.
      await page.evaluate(() => fetch('/api/v1/status'));
      expect(reads(seen.slice(before))).toEqual([
        '/api/v1/dashboard?includeHidden=true',
      ]);
    });

    test('the request watch sees a details read, so a silent one would fail', async ({
      page,
    }) => {
      const { seen, before } = await open(page);
      await page.evaluate(() =>
        fetch('/api/v1/pull-requests/details?forge=hub&fullName=o/r&number=2'),
      );
      expect(reads(seen.slice(before))).toContain(
        '/api/v1/pull-requests/details?forge=hub&fullName=o/r&number=2',
      );
    });

    test('axe finds nothing in light and dark', async ({ page }) => {
      await open(page);
      for (const scheme of ['light', 'dark'] as const) {
        await page.emulateMedia({ colorScheme: scheme });
        const results = await new AxeBuilder({ page })
          .include('#hidden-prs-panel')
          .analyze();
        expect(results.violations, scheme).toEqual([]);
      }
    });
  });
}
