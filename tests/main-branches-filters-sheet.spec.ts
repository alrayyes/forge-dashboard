import AxeBuilder from '@axe-core/playwright';
import { expect, type Page, type Route } from '@playwright/test';
import { dashboardBody } from './dashboard-body-helper';
import { createFirstRefreshGate, twoFrames } from './first-refresh-gate-helper';
import { forgeHealth } from './forge-health-helper';
import { mainBranchesBody } from './main-branches-body-helper';
import { countFields, draftFields, navCountsFor } from './nav-counts-helper';
import { test } from './server-fixture';
import { setTheme } from './theme-helper';

// #6820: on a phone Main branches keeps its status, forge and advisory pills
// behind the same Filters button and sheet as the list pages. Why not a lower
// layer: the component test (web/src/lib/branches-filter-sheet.component.ts)
// proves the sheet's move-in, move-out, focus and counts. This spec measures
// what only the real stylesheet, the real shell and a real 390, 768 and 1280
// layout give: the 44px target, no horizontal overflow, axe in both themes.
// Mocks the dashboard and main-branches reads only.

const minutesAgo = (n: number) =>
  new Date(Date.now() - n * 60_000).toISOString();

function row(
  fullName: string,
  status: 'failed' | 'passed',
  forge: 'github' | 'forgejo',
  age: number,
) {
  return {
    forge,
    fullName,
    url: `https://example.com/${fullName}`,
    branch: 'main',
    status,
    commit: {
      sha: 'd98f3c2',
      subject: `fix: change in ${fullName}`,
      author: 'sre-dev',
      committedAt: minutesAgo(age),
    },
    failingJobs: status === 'failed' ? ['lint'] : [],
    queuedOnly: false,
    checks: {
      passed: 0,
      skipped: 0,
      running: 0,
      waiting: 0,
      failed: 0,
      unknown: 0,
    },
    latestRelease: null,
    finishedAt: minutesAgo(12),
    durationSeconds: 252,
    runUrl: `https://example.com/${fullName}/actions/runs/1`,
    staleSince: null,
  };
}

const ROWS = [
  row('acme/ingress', 'failed', 'github', 10),
  row('infra/homelab', 'failed', 'forgejo', 20),
  row('acme/auth', 'passed', 'github', 30),
  row('acme/billing', 'passed', 'forgejo', 40),
];

const BOARD = mainBranchesBody({
  generatedAt: new Date().toISOString(),
  forges: [forgeHealth('github'), forgeHealth('forgejo')],
  counts: {
    failed: 2,
    passed: 2,
    running: 0,
    cancelled: 0,
    awaitingApproval: 0,
    unknown: 0,
    none: 0,
    total: 4,
  },
  branches: ROWS,
});

async function mock(page: Page) {
  await page.route('**/api/v1/dashboard/stream*', (route) => route.abort());
  const gate = createFirstRefreshGate();
  page.on('request', (r) => {
    if (r.isNavigationRequest() && r.frame() === page.mainFrame())
      gate.newDocument();
  });
  await page.route('**/api/v1/dashboard*', async (route: Route) => {
    await gate.trackDashboard(() =>
      route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify(
          dashboardBody({
            generatedAt: new Date().toISOString(),
            readIntervalSeconds: 60,
            forges: [forgeHealth('github'), forgeHealth('forgejo')],
            pullRequests: [],
            issues: [],
            repos: [],
            hiddenDrafts: 0,
            ...countFields(navCountsFor([], 0)),
            ...draftFields({
              pullRequests: 0,
              releases: 0,
              bots: 0,
              issues: 0,
            }),
            autoMerged: [],
            queuedActions: [],
            recentlyStarted: false,
            hideDependencyDashboard: false,
            ignoredTitlesSet: false,
            mainBranches: BOARD,
            mainBranchPage: BOARD,
            firstRefreshDone: true,
          }),
        ),
      }),
    );
  });
  await page.route('**/api/v1/main-branches', async (route: Route) => {
    await gate.wait();
    await twoFrames(page);
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify(BOARD),
    });
  });
}

const rows = (page: Page) => page.locator('[data-testid="main-branch-row"]');
const AXE_TAGS = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'];

const open = async (page: Page, theme: string) => {
  await mock(page);
  await page.goto('/');
  await setTheme(page, theme);
  await page.reload();
  await expect(rows(page)).toHaveCount(4);
};

test.describe('Main branches Filters sheet (#6820)', () => {
  for (const theme of ['light', 'dark']) {
    for (const width of [390]) {
      test(`${width}px ${theme}: a 44px Filters button, the pills in the sheet, axe clean`, async ({
        page,
      }) => {
        await page.setViewportSize({ width, height: 844 });
        await open(page, theme);

        const button = page.getByRole('button', { name: /^Filters/ });
        await expect(button).toBeVisible();
        expect(
          (await button.boundingBox())?.height ?? 0,
        ).toBeGreaterThanOrEqual(44);
        await expect(
          page.getByRole('radio', { name: /^Failing/ }),
        ).toBeHidden();
        expect(
          await page.evaluate(
            () =>
              document.documentElement.scrollWidth <=
              document.documentElement.clientWidth,
          ),
        ).toBe(true);

        await button.click();
        const sheet = page.getByRole('dialog', { name: 'Filters' });
        await expect(sheet).toBeVisible();
        const failing = sheet.getByRole('radio', { name: /^Failing/ });
        expect(
          (await failing.boundingBox())?.height ?? 0,
        ).toBeGreaterThanOrEqual(24);
        await failing.click();
        await expect(rows(page)).toHaveCount(2);
        await expect(button).toHaveText('Filters (1)');
        expect(
          (await new AxeBuilder({ page }).withTags(AXE_TAGS).analyze())
            .violations,
        ).toEqual([]);

        await sheet.getByRole('button', { name: 'Show 2 results' }).click();
        await expect(sheet).toBeHidden();
        await expect(button).toBeFocused();
      });
    }

    // The phone layout is 760px and under, as on the list pages, so 768 is
    // the tablet that keeps the pills in the page.
    for (const width of [768, 1280]) {
      test(`${width}px ${theme}: no Filters sheet, the pills stay in the page`, async ({
        page,
      }) => {
        await page.setViewportSize({ width, height: 800 });
        await open(page, theme);

        await expect(
          page.getByRole('radio', { name: /^Failing/ }),
        ).toBeVisible();
        // The button only shows and hides them here (#5896).
        await expect(
          page.getByRole('button', { name: /^Filters/ }),
        ).not.toHaveAttribute('aria-haspopup');
        expect(
          (await new AxeBuilder({ page }).withTags(AXE_TAGS).analyze())
            .violations,
        ).toEqual([]);
      });
    }
  }
  // The sheet and the pills answer to one condition: wherever the Filters
  // button opens a sheet the inline pills are not drawn, and elsewhere they
  // stay in the page (#5896). The phone query also covers a short window held sideways, wider than 760px.
  for (const [label, width, height] of [
    ['321px', 321, 800],
    ['421px', 421, 800],
    ['500px', 500, 800],
    ['600px', 600, 800],
    ['760px', 760, 800],
    ['761px', 761, 800],
    ['short landscape 900x400', 900, 400],
  ] as const) {
    test(`${label}: a Filters sheet and inline pills are never offered together`, async ({
      page,
    }) => {
      await page.setViewportSize({ width, height });
      await open(page, 'light');
      const phone = await page.evaluate(
        () =>
          matchMedia(
            '(width <= 760px), (max-height: 440px) and (orientation: landscape)',
          ).matches,
      );
      const button = page.getByRole('button', { name: /^Filters/ });
      const pill = page.locator('.mb-bar .filter-pill').first();
      await expect(button).toBeVisible();
      if (phone) {
        await expect(button).toHaveAttribute('aria-haspopup', 'dialog');
        await expect(pill).toBeHidden();
      } else {
        await expect(button).not.toHaveAttribute('aria-haspopup');
        await expect(pill).toBeVisible();
      }
    });
  }

  test('leaving the page leaves no sheet listener behind', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await open(page, 'light');
    await page.evaluate(() => {
      const mq = matchMedia('(width <= 760px)');
      const add = EventTarget.prototype.addEventListener;
      const remove = EventTarget.prototype.removeEventListener;
      let live = 0;
      (window as unknown as { liveMq: () => number }).liveMq = () => live;
      EventTarget.prototype.addEventListener = function (t, ...a) {
        if (this instanceof MediaQueryList && t === 'change') live++;
        return add.call(this, t, ...(a as [never]));
      };
      EventTarget.prototype.removeEventListener = function (t, ...a) {
        if (this instanceof MediaQueryList && t === 'change') live--;
        return remove.call(this, t, ...(a as [never]));
      };
      void mq;
    });
    const before = await page.evaluate(() =>
      (window as unknown as { liveMq: () => number }).liveMq(),
    );
    // A client-side step, so the counter patched above survives it. On a
    // phone Insights lives in the More sheet, so open that first (#6170).
    await page.getByRole('button', { name: /^More/ }).click();
    await page
      .getByRole('dialog', { name: 'More' })
      .getByRole('link', { name: /Insights/ })
      .evaluate((a) => (a as HTMLElement).click());
    await expect(page).toHaveURL(/insights/);
    const after = await page.evaluate(() =>
      (window as unknown as { liveMq: () => number }).liveMq(),
    );
    // Main branches' own listener is gone; the new page adds at most its own.
    expect(after).toBeLessThanOrEqual(before);
  });
});
