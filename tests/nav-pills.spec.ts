import AxeBuilder from '@axe-core/playwright';
import { expect, type Page, type Route } from '@playwright/test';
import { dashboardBody } from './dashboard-body-helper';
import { forgeHealth } from './forge-health-helper';
import {
  branchFields,
  countFields,
  mainBranchPageFor,
} from './nav-counts-helper';
import { test } from './server-fixture';

// Every nav item shows how many items its page lists and how many of them are
// failing: a neutral total, then a red failed count with a warning glyph,
// shown only above zero. Design: docs/design/1315-nav-counts. The counts come
// from `countsByKind` on /api/v1/dashboard; the page only draws them.
// https://github.com/alrayyes/forge-dashboard/issues/1315

type Pair = { total: number; failed: number };
type Counts = {
  branches: Pair;
  pullRequests: Pair;
  issues: { total: number };
  releases: Pair;
  bots: Pair;
};

const MIXED: Counts = {
  branches: { total: 12, failed: 3 },
  pullRequests: { total: 27, failed: 5 },
  issues: { total: 9 },
  releases: { total: 2, failed: 0 },
  bots: { total: 14, failed: 1 },
};

const CLEAN: Counts = {
  branches: { total: 12, failed: 0 },
  pullRequests: { total: 24, failed: 0 },
  issues: { total: 9 },
  releases: { total: 2, failed: 0 },
  bots: { total: 8, failed: 0 },
};

// The Branches badge counts the main branch rows the snapshot carries, so the
// `branches` pair becomes that many rows rather than a number sent as is.
function snapshot({ branches, ...navCounts }: Counts) {
  return dashboardBody({
    generatedAt: new Date().toISOString(),
    forges: [forgeHealth('github')],
    pullRequests: [],
    issues: [],
    ...countFields(navCounts),
    ...branchFields(mainBranchPageFor(branches.total, branches.failed)),
  });
}

// The answer changes with `state.counts`, so a test can say what a refresh
// finds.
async function serve(page: Page, state: { counts: Counts }) {
  const answer = (route: Route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify(snapshot(state.counts)),
    });
  await page.route('**/api/v1/dashboard/stream*', (r: Route) => r.abort());
  await page.route('**/api/v1/dashboard*', answer);
  await page.route('**/api/v1/dashboard/refresh*', answer);
}

const header = (page: Page, href: string) =>
  page.locator(`.app-nav a[href="${href}"]`);
const tab = (page: Page, href: string) =>
  page.locator(`.bottom-nav a[href="${href}"]`);

test.describe('nav counts: a total and a red failed count (#1315)', () => {
  test('Branches shows the total and a red failed count, and says both in its name', async ({
    page,
  }) => {
    await serve(page, { counts: MIXED });
    await page.goto('/settings.html');

    const link = header(page, '/');
    await expect(link.locator('.nav-total')).toHaveText('12');
    await expect(link.locator('.nav-failed')).toHaveText('3');
    await expect(link).toHaveAccessibleName(
      '12 3 9, Branches, 12 total, 3 failing, 9 passing',
    );
  });

  test('Pull requests, Releases and Bots each show a total and, when some fail, a failed count', async ({
    page,
  }) => {
    await serve(page, { counts: MIXED });
    await page.goto('/settings.html');

    await expect(
      header(page, '/pull-requests.html').locator('.nav-total'),
    ).toHaveText('27');
    await expect(
      header(page, '/pull-requests.html').locator('.nav-failed'),
    ).toHaveText('5');
    await expect(header(page, '/bots.html').locator('.nav-total')).toHaveText(
      '14',
    );
    await expect(header(page, '/bots.html').locator('.nav-failed')).toHaveText(
      '1',
    );
    await expect(
      header(page, '/releases.html').locator('.nav-total'),
    ).toHaveText('2');
  });

  test('Issues has no failing notion, so it shows the total only', async ({
    page,
  }) => {
    await serve(page, { counts: MIXED });
    await page.goto('/settings.html');

    const link = header(page, '/issues.html');
    await expect(link.locator('.nav-total')).toHaveText('9');
    await expect(link.locator('.nav-failed')).toHaveCount(0);
    await expect(link).toHaveAccessibleName('9, Issues, 9 total');
  });

  test('nothing failing shows no red number, and no empty pill', async ({
    page,
  }) => {
    await serve(page, { counts: CLEAN });
    await page.goto('/settings.html');

    await expect(page.locator('.app-nav .nav-failed')).toHaveCount(0);
    await expect(header(page, '/')).toHaveAccessibleName(
      '12, Branches, 12 passing',
    );
  });

  test('a zero is never drawn: Branches with no rows has no pill at all', async ({
    page,
  }) => {
    await serve(page, {
      counts: { ...CLEAN, branches: { total: 0, failed: 0 } },
    });
    await page.goto('/settings.html');

    await expect(header(page, '/')).toBeVisible();
    await expect(header(page, '/').locator('.nav-total')).toHaveCount(0);
    await expect(header(page, '/')).toHaveAccessibleName('Branches');
  });

  test('a page with nothing to show leaves the nav, but Releases stays (#1228, #8066)', async ({
    page,
  }) => {
    await serve(page, {
      counts: {
        ...CLEAN,
        issues: { total: 0 },
        releases: { total: 0, failed: 0 },
        bots: { total: 0, failed: 0 },
      },
    });
    await page.goto('/settings.html');
    await expect(header(page, '/')).toBeVisible();

    // Releases joins Branches once its count is known, with no number at zero.
    // Waiting for it first means the absent links below are asserted after the
    // counts arrived, not before.
    await expect(header(page, '/releases.html')).toBeVisible();
    await expect(
      header(page, '/releases.html').locator('.nav-pills'),
    ).toHaveCount(0);
    for (const href of ['/issues.html', '/bots.html'])
      await expect(header(page, href)).toHaveCount(0);
  });

  test('red is never alone: every failed pill carries a warning glyph', async ({
    page,
  }) => {
    await serve(page, { counts: MIXED });
    await page.goto('/settings.html');

    const failed = page.locator('.app-nav .nav-failed');
    await expect(failed).toHaveCount(3);
    for (const pill of await failed.all())
      await expect(pill.locator('svg[aria-hidden="true"]')).toHaveCount(1);
  });

  test('a refresh changes the numbers without a reload', async ({ page }) => {
    const state = { counts: MIXED };
    await serve(page, state);
    await page.goto('/pull-requests.html');
    await expect(header(page, '/').locator('.nav-failed')).toHaveText('3');

    state.counts = { ...MIXED, branches: { total: 13, failed: 0 } };
    await page.locator('#force-refresh-button').click();

    // 13 passing of 13: the one count says it all (#3489).
    await expect(header(page, '/').locator('.nav-pills')).toHaveText('13');
    await expect(header(page, '/').locator('.nav-failed')).toHaveCount(0);
  });

  // The pages that load no snapshot of their own (Branches, Insights,
  // Settings…) ask for the counts once, so they have to ask again or the
  // numbers go stale while the page is open.
  for (const path of ['/settings.html', '/insights.html']) {
    test(`${path} keeps the numbers current without a reload`, async ({
      page,
    }) => {
      const state = { counts: MIXED };
      await page.clock.install();
      await serve(page, state);
      await page.goto(path);
      await expect(header(page, '/').locator('.nav-failed')).toHaveText('3');

      state.counts = { ...MIXED, branches: { total: 12, failed: 0 } };
      await page.clock.runFor(31_000);

      await expect(header(page, '/').locator('.nav-failed')).toHaveCount(0);
      await expect(header(page, '/')).toHaveAccessibleName(
        '12, Branches, 12 passing',
      );
    });
  }

  test('the Branches page keeps the numbers current without a reload', async ({
    page,
  }) => {
    const state = { counts: MIXED };
    await page.clock.install();
    await serve(page, state);
    await page.route('**/api/v1/main-branches', (route: Route) =>
      route.fulfill({
        status: 200,
        contentType: 'application/json',
        // The page's own read is what the pill follows on this page.
        body: JSON.stringify(
          mainBranchPageFor(
            state.counts.branches.total,
            state.counts.branches.failed,
          ),
        ),
      }),
    );
    await page.goto('/');
    await expect(header(page, '/').locator('.nav-failed')).toHaveText('3');

    state.counts = { ...MIXED, branches: { total: 12, failed: 5 } };
    await page.clock.runFor(61_000);

    await expect(header(page, '/').locator('.nav-failed')).toHaveText('5');
  });

  // A hidden tab has nobody to show the numbers to, so it does not ask; and a
  // tab that becomes visible again asks at once instead of waiting out the
  // interval.
  test('a hidden tab does not poll, and showing it again reads at once', async ({
    page,
  }) => {
    const state = { counts: MIXED };
    let reads = 0;
    await page.clock.install();
    await page.route('**/api/v1/dashboard/stream*', (r: Route) => r.abort());
    await page.route('**/api/v1/dashboard*', (route: Route) => {
      reads += 1;
      return route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify(snapshot(state.counts)),
      });
    });
    await page.goto('/settings.html');
    await expect(header(page, '/').locator('.nav-failed')).toHaveText('3');
    await page.evaluate(() => {
      Object.defineProperty(document, 'hidden', {
        configurable: true,
        get: () => true,
      });
    });
    const before = reads;

    await page.clock.runFor(95_000);
    expect(reads).toBe(before);

    state.counts = { ...MIXED, branches: { total: 12, failed: 0 } };
    await page.evaluate(() => {
      Object.defineProperty(document, 'hidden', {
        configurable: true,
        get: () => false,
      });
      document.dispatchEvent(new Event('visibilitychange'));
    });

    await expect(header(page, '/').locator('.nav-failed')).toHaveCount(0);
  });

  test('a page that loads its own snapshot does not poll the counts a second time', async ({
    page,
  }) => {
    let reads = 0;
    await page.clock.install();
    await page.route('**/api/v1/dashboard/stream*', (r: Route) => r.abort());
    await page.route(
      /\/api\/v1\/dashboard(\/refresh)?(\?.*)?$/,
      (route: Route) => {
        reads += 1;
        return route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({
            ...snapshot(MIXED),
            readIntervalSeconds: 600,
          }),
        });
      },
    );
    await page.goto('/pull-requests.html');
    await expect(header(page, '/').locator('.nav-failed')).toHaveText('3');
    const before = reads;

    await page.clock.runFor(95_000);

    // The page's own poll may read; the layout adds none of its own.
    expect(reads - before).toBeLessThanOrEqual(0);
  });

  test('a three-digit total with a failed count fits the bar without clipping', async ({
    page,
  }) => {
    await serve(page, {
      counts: { ...MIXED, pullRequests: { total: 128, failed: 24 } },
    });
    await page.setViewportSize({ width: 1280, height: 800 });
    await page.goto('/settings.html');

    const overflow = await page.evaluate(
      () =>
        document.documentElement.scrollWidth -
        document.documentElement.clientWidth,
    );
    expect(overflow).toBeLessThanOrEqual(0);
    await expect(
      header(page, '/pull-requests.html').locator('.nav-total'),
    ).toHaveText('128');
  });

  test('the header stays inside a 768px window', async ({ page }) => {
    await serve(page, { counts: MIXED });
    await page.setViewportSize({ width: 768, height: 800 });
    await page.goto('/settings.html');

    const overflow = await page.evaluate(
      () =>
        document.documentElement.scrollWidth -
        document.documentElement.clientWidth,
    );
    expect(overflow).toBeLessThanOrEqual(0);
  });
});

// Every other test here mocks /api/v1/dashboard. This one asks the real server,
// so the shape the nav reads is checked against the shape the server sends.
test.describe('the real server serves what the nav reads (#1315)', () => {
  test('/api/v1/dashboard carries countsByKind in the shape the page reads', async ({
    page,
  }) => {
    // needsYou is left out until the server has read every list once (#8875),
    // and asking for the dashboard is what starts that read.
    await expect
      .poll(async () => {
        const read = await page.request.get('/api/v1/dashboard');
        return (await read.json()).countsByKind.needsYou;
      })
      .toBeDefined();
    const res = await page.request.get('/api/v1/dashboard');
    const body = await res.json();

    expect(res.ok()).toBe(true);
    // The Branches badge is not here: the page counts the rows in
    // mainBranches (#2886).
    const checkedCount = {
      total: expect.any(Number),
      running: expect.any(Number),
      queued: expect.any(Number),
      failed: expect.any(Number),
      passed: expect.any(Number),
      cancelled: expect.any(Number),
      noChecks: expect.any(Number),
      awaitingApproval: expect.any(Number),
      behindBase: expect.any(Number),
      inConflict: expect.any(Number),
    };
    expect(body.countsByKind).toEqual({
      regular: checkedCount,
      issues: { total: expect.any(Number) },
      release: checkedCount,
      dependency: checkedCount,
      leakedSecrets: 0,
      milestones: { total: 0 },
      needsYou: { total: 0, urgent: 0, unread: [] },
    });
  });

  test('a user with nothing tracked sees Branches and Releases, and no pills', async ({
    page,
  }) => {
    await page.goto('/settings.html');

    await expect(header(page, '/')).toBeVisible();
    await expect(header(page, '/releases.html')).toBeVisible();
    await expect(header(page, '/pull-requests.html')).toHaveCount(0);
    await expect(page.locator('.app-nav .nav-pills')).toHaveCount(0);
  });
});

test.describe('nav counts on a phone (#1315)', () => {
  test.beforeEach(async ({ page }) => {
    await page.setViewportSize({ width: 360, height: 740 });
  });

  test('the tab bar keeps both numbers, above the icon, every tab fits and is named for them', async ({
    page,
  }) => {
    await serve(page, { counts: MIXED });
    await page.goto('/settings.html');

    const branches = tab(page, '/');
    await expect(branches.locator('.nav-total')).toHaveText('12');
    await expect(branches.locator('.nav-failed')).toHaveText('3');
    await expect(tab(page, '/bots.html').locator('.nav-total')).toHaveText(
      '14',
    );
    await expect(tab(page, '/bots.html').locator('.nav-failed')).toHaveText(
      '1',
    );
    const pills = await branches.locator('.nav-pills').boundingBox();
    const icon = await branches.locator('svg').last().boundingBox();
    expect((pills?.y ?? 0) + (pills?.height ?? 0)).toBeLessThanOrEqual(
      icon?.y ?? 0,
    );

    const bar = await page.locator('.bottom-nav').boundingBox();
    for (const t of await page.locator('.bottom-nav a').all()) {
      const box = await t.boundingBox();
      expect(box?.x ?? -1).toBeGreaterThanOrEqual(0);
      expect((box?.x ?? 999) + (box?.width ?? 999)).toBeLessThanOrEqual(
        (bar?.width ?? 0) + 0.5,
      );
      expect(box?.height).toBeGreaterThanOrEqual(44);
    }

    // The wording for each combination of counts is proved in
    // web/src/lib/nav-labels.test.ts; this only checks each tab is wired to it.
    await expect(branches).toHaveAccessibleName(
      '12 3 9 Branches, 3 failing, 9 passing',
    );
    await expect(tab(page, '/pull-requests.html')).toHaveAccessibleName(
      '27 5 PRs, 5 failing',
    );
    await expect(tab(page, '/releases.html')).toHaveAccessibleName(
      '2 Releases',
    );
    await expect(tab(page, '/bots.html')).toHaveAccessibleName(
      '14 1 Bots, 1 failing',
    );
  });

  test('with three digits and a failed count, no pill spills out of its tab', async ({
    page,
  }) => {
    await serve(page, {
      counts: {
        branches: { total: 128, failed: 24 },
        pullRequests: { total: 128, failed: 24 },
        issues: { total: 128 },
        releases: { total: 128, failed: 24 },
        bots: { total: 128, failed: 24 },
      },
    });
    await page.goto('/settings.html');
    await expect(page.locator('.bottom-nav .nav-failed').first()).toBeVisible();

    const spills = await page.$$eval('.bottom-nav a', (links) =>
      links.flatMap((link) => {
        const tab = link.getBoundingClientRect();
        const box = link.querySelector('.nav-pills')?.getBoundingClientRect();
        if (!box) return [];
        return box.left < tab.left - 0.5 || box.right > tab.right + 0.5
          ? [link.getAttribute('href') ?? '']
          : [];
      }),
    );

    expect(spills).toEqual([]);
  });

  test('every failed pill on the tab bar keeps its glyph', async ({ page }) => {
    await serve(page, {
      counts: { ...MIXED, pullRequests: { total: 128, failed: 24 } },
    });
    await page.goto('/settings.html');

    const failed = page.locator('.bottom-nav .nav-failed');
    await expect(failed).toHaveCount(3);
    for (const pill of await failed.all())
      await expect(pill.locator('svg[aria-hidden="true"]')).toHaveCount(1);
  });
});

test.describe('nav counts are accessible (#1315)', () => {
  const tags = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'];

  // One run keeps axe in this journey (a11y rule). The other three scheme by
  // size combinations are asserted, over the same shared nav, by
  // nav-telemetry-pills and nav-branches-pills (#1502).
  test('no axe violations with the pills, including contrast (phone, dark)', async ({
    page,
  }) => {
    await page.emulateMedia({ colorScheme: 'dark' });
    await page.setViewportSize({ width: 360, height: 740 });
    await serve(page, { counts: MIXED });
    await page.goto('/settings.html');
    await expect(page.locator('.bottom-nav .nav-failed')).not.toHaveCount(0);

    expect(
      (await new AxeBuilder({ page }).withTags(tags).analyze()).violations,
    ).toEqual([]);
  });
});
