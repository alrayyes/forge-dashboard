import AxeBuilder from '@axe-core/playwright';
import { expect, type Page } from '@playwright/test';
import { fullDashboard } from './server-fields-helper';
import { test } from './server-fixture';

// https://github.com/alrayyes/forge-dashboard/issues/6740

// The bar's own tabs. The fixture has a release, so Releases holds the slot
// Issues has without one (#7380); Issues, Insights and Settings are in the More
// sheet.
const TABS = [
  ['Branches', '/'],
  ['PRs', '/pull-requests'],
  ['Bots', '/bots'],
  ['Releases', '/releases'],
] as const;
const FROM = [
  ...TABS.map(([, p]) => p),
  '/issues',
  '/insights',
  '/settings',
] as const;

test.use({ hasTouch: true, viewport: { width: 390, height: 780 } });

const row = (
  number: number,
  title: string,
  extra: { kind?: string; ci?: string } = {},
) => ({
  forge: 'github',
  repo: 'alrayyes/forge-dashboard',
  number,
  title,
  url: `https://example.com/pulls/${number}`,
  author: 'alrayyes',
  draft: false,
  kind: 'regular',
  ci: 'success',
  labels: [],
  createdAt: new Date(Date.now() - 3_600_000).toISOString(),
  updatedAt: new Date(Date.now() - 60_000).toISOString(),
  mergeStatus: 'mergeable',
  behind: false,
  ...extra,
});

// Every tab carries a count, so the bar has its five tabs and its pills.
async function withCounts(page: Page) {
  await page.route('**/api/v1/dashboard/stream*', (r) => r.abort());
  await page.route('**/api/v1/dashboard*', (route) => {
    const body = fullDashboard(
      [
        row(1, 'A change'),
        row(2, 'Another change', { ci: 'failure' }),
        row(3, 'Release 1.2.0', { kind: 'release' }),
        row(4, 'Bump a dependency', { kind: 'dependency', ci: 'failure' }),
      ],
      [
        {
          forge: 'github',
          repo: 'alrayyes/forge-dashboard',
          number: 5,
          title: 'An issue',
          url: 'https://example.com/issues/5',
          author: 'alrayyes',
          labels: [],
          createdAt: new Date(Date.now() - 3_600_000).toISOString(),
          updatedAt: new Date(Date.now() - 60_000).toISOString(),
        },
      ],
    );
    body.navCounts.issues = { total: 9 };
    body.countsByKind.issues = { total: 9 };
    return route.fulfill({ json: body });
  });
}

const path = (url: string) => new URL(url).pathname.replace(/\.html$/, '');

test.describe('bottom nav taps (#6740)', () => {
  test('every tab opens on the first touch tap, from every page', async ({
    page,
  }) => {
    await withCounts(page);
    const misses: string[] = [];
    for (const from of FROM) {
      await page.goto(from === '/' ? '/' : `${from}.html`);
      await expect(page.locator('.bottom-nav-label')).toHaveCount(5);
      for (let round = 0; round < 3; round++) {
        for (const [name, to] of TABS) {
          const link = page.locator(
            `.bottom-nav-link:has(.bottom-nav-label:text-is("${name}"))`,
          );
          await expect(link).toBeVisible();
          if (path(page.url()) === to) continue;
          await link.tap();
          try {
            await page.waitForURL((u) => path(u.href) === to, {
              timeout: 3000,
            });
          } catch {
            misses.push(`${name} from ${path(page.url())}`);
          }
          await expect(page.locator('.bottom-nav-label')).toHaveCount(5);
        }
      }
    }
    expect(misses).toEqual([]);
  });

  test('Issues opens from the More sheet on the first tap', async ({
    page,
  }) => {
    await withCounts(page);
    await page.goto('/insights.html');
    await expect(page.locator('.bottom-nav-label')).toHaveCount(5);
    await page.getByRole('button', { name: /^More/ }).tap();
    await page.locator('.more-sheet a[href="/issues.html"]').tap();
    await page.waitForURL((u) => path(u.href) === '/issues', {
      timeout: 3000,
    });
    await expect(page.getByText('An issue')).toBeVisible();
  });

  test('a tapped tab keeps its box while :hover sticks', async ({ page }) => {
    await withCounts(page);
    await page.goto('/insights.html');
    await expect(page.locator('.bottom-nav-label')).toHaveCount(5);
    const boxes = () =>
      page.$$eval('.bottom-nav-link', (ls) =>
        ls.map((l) => {
          const b = l.getBoundingClientRect();
          return [b.x, b.y, b.width, b.height];
        }),
      );
    const before = await boxes();
    const tab = page.locator('.bottom-nav-link').nth(1);
    await tab.hover();
    expect(await boxes()).toEqual(before);
  });

  // The taps above cannot reproduce a weak connection: they guard against a
  // tab that misses a tap for any other reason. What does lose a tap is the
  // next page's code taking long to arrive.
  test('a tap whose page code is slow shows at once, then loads the page', async ({
    page,
  }) => {
    await withCounts(page);
    await page.goto('/insights.html');
    await expect(page.locator('.bottom-nav-label')).toHaveCount(5);
    // The next page's code never answers, as on a stalled connection.
    const stalled = () => {};
    await page.route('**/_app/immutable/**', stalled);
    const tab = page.locator('.bottom-nav-link:has-text("Releases")');
    await tab.tap();
    // The tap shows at once, before the page arrives.
    await expect(tab).toHaveAttribute('aria-busy', 'true');
    await expect(page).toHaveURL(/insights/);
    // The connection recovers; the fallback is a full load of the page.
    await page.unroute('**/_app/immutable/**', stalled);
    await page.waitForURL((u) => path(u.href) === '/releases', {
      timeout: 8000,
      waitUntil: 'load',
    });
    await expect(page.getByText('Release 1.2.0')).toBeVisible();
  });

  test('a move the Settings page cancels leaves no tab lit and no reload', async ({
    page,
  }) => {
    await withCounts(page);
    await page.goto('/settings.html#connections');
    await expect(page.locator('#renovate-rebase-label')).toBeEnabled();
    await page.locator('#github-username').fill('typed-not-saved');
    let loads = 0;
    page.on('load', () => loads++);
    page.once('dialog', (dialog) => void dialog.dismiss());
    const tab = page.locator('.bottom-nav-link:has-text("Releases")');
    await tab.tap();
    await expect(page.locator('#github-username')).toHaveValue(
      'typed-not-saved',
    );
    // Well past the four seconds a stalled move waits.
    const lit: boolean[] = [];
    for (let i = 0; i < 12; i++) {
      lit.push((await tab.getAttribute('aria-busy')) === 'true');
      await page.waitForTimeout(500);
    }
    expect(lit).not.toContain(true);
    await expect(page).toHaveURL(/settings\.html/);
    expect(loads).toBe(0);
  });

  const AXE_TAGS = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'];
  for (const scheme of ['light', 'dark'] as const) {
    test(`the pending tab passes axe (${scheme})`, async ({ page }) => {
      await page.emulateMedia({ colorScheme: scheme });
      await withCounts(page);
      await page.goto('/insights.html');
      await expect(page.locator('.bottom-nav-label')).toHaveCount(5);
      // The state a stalled tap leaves for four seconds, held still for axe.
      await page.evaluate(() =>
        document
          .querySelector('.bottom-nav-link[href="/releases.html"]')
          ?.setAttribute('aria-busy', 'true'),
      );
      const results = await new AxeBuilder({ page })
        .withTags(AXE_TAGS)
        .include('.bottom-nav')
        .analyze();
      expect(results.violations).toEqual([]);
    });
  }
});
