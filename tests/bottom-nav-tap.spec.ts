import { expect, type Page } from '@playwright/test';
import { dashboardBody } from './dashboard-body-helper';
import { forgeHealth } from './forge-health-helper';
import {
  branchFields,
  countFields,
  draftFields,
  mainBranchPageFor,
} from './nav-counts-helper';
import { test } from './server-fixture';

// https://github.com/alrayyes/forge-dashboard/issues/6740

const TABS = [
  ['Branches', '/'],
  ['PRs', '/pull-requests'],
  ['Releases', '/releases'],
  ['Bots', '/bots'],
  ['Issues', '/issues'],
  ['Insights', '/insights'],
  ['Settings', '/settings'],
] as const;

test.use({ hasTouch: true, viewport: { width: 390, height: 780 } });

const pageOf = (total: number, failed: number) => ({
  total,
  running: 0,
  failed,
  passed: total - failed,
  cancelled: 0,
  noChecks: 0,
  behind: 0,
});

// The Branches rows, with the check counts the API schema requires.
function branches(total: number, failed: number) {
  const rows = JSON.parse(JSON.stringify(mainBranchPageFor(total, failed)));
  for (const row of rows.branches ?? [])
    row.checks = { unknown: 0, ...row.checks };
  return rows;
}

let tick = 0;
async function withCounts(page: Page) {
  await page.route('**/api/v1/dashboard/stream*', (r) => r.abort());
  await page.route('**/api/v1/dashboard*', (route) => {
    tick++;
    return route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify(
        dashboardBody({
          generatedAt: new Date().toISOString(),
          forges: [forgeHealth('github')],
          pullRequests: [],
          issues: [],
          ...countFields({
            pullRequests: pageOf(27 + (tick % 3), 5),
            issues: pageOf(9, 0),
            releases: pageOf(2, 0),
            bots: pageOf(14, 1),
          }),
          ...draftFields({
            pullRequests: 0,
            issues: 0,
            releases: 0,
            bots: 0,
          }),
          ...branchFields(branches(12, 3)),
          firstRefreshDone: true,
          repos: [],
          hiddenDrafts: 0,
          autoMerged: [],
          queuedActions: [],
          readIntervalSeconds: 60,
          recentlyStarted: false,
          hideDependencyDashboard: false,
          ignoredTitlesSet: false,
        }),
      ),
    });
  });
}

const path = (url: string) => new URL(url).pathname.replace(/\.html$/, '');

test.describe('bottom nav taps (#6740)', () => {
  test('every tab opens on the first touch tap, from every page', async ({
    page,
  }) => {
    await withCounts(page);
    const misses: string[] = [];
    for (const [, from] of TABS) {
      await page.goto(from === '/' ? '/' : `${from}.html`);
      await expect(page.locator('.bottom-nav-label')).toHaveCount(7);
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
          await expect(page.locator('.bottom-nav-label')).toHaveCount(7);
        }
      }
    }
    expect(misses).toEqual([]);
  });

  test('a tapped tab keeps its box while :hover sticks', async ({ page }) => {
    await withCounts(page);
    await page.goto('/insights.html');
    await expect(page.locator('.bottom-nav-label')).toHaveCount(7);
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

  test('a tap whose page code is slow to arrive still opens the page', async ({
    page,
  }) => {
    await withCounts(page);
    await page.goto('/insights.html');
    await expect(page.locator('.bottom-nav-label')).toHaveCount(7);
    // The next page's code never answers, as on a stalled connection.
    // Reloading fetches the page itself, which is not held.
    await page.route('**/_app/immutable/**', () => {});
    const tab = page.locator('.bottom-nav-link:has-text("Releases")');
    await tab.tap();
    // The tap shows at once, before the page arrives.
    await expect(tab).toHaveAttribute('data-pending', 'true');
    await page.waitForURL((u) => path(u.href) === '/releases', {
      timeout: 8000,
      waitUntil: 'commit',
    });
  });
});
