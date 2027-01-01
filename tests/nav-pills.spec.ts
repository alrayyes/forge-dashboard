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
// The pills themselves, their polling and their layout are in
// web/src/routes/(app)/nav-pills.component.ts (#5931). Here: what the real server
// serves, and the axe scan of the whole page.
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

async function serve(page: Page, counts: Counts) {
  await page.route('**/api/v1/dashboard/stream*', (r: Route) => r.abort());
  await page.route('**/api/v1/dashboard*', (route: Route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify(snapshot(counts)),
    }),
  );
}

const header = (page: Page, href: string) =>
  page.locator(`.app-nav a[href="${href}"]`);

// The axe scan below mocks /api/v1/dashboard. These ask the real server,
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
    await serve(page, MIXED);
    await page.goto('/settings.html');
    await expect(page.locator('.bottom-nav .nav-failed')).not.toHaveCount(0);

    expect(
      (await new AxeBuilder({ page }).withTags(tags).analyze()).violations,
    ).toEqual([]);
  });
});
