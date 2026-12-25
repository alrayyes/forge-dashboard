import AxeBuilder from '@axe-core/playwright';
import { expect, type Page, type Request, type Route } from '@playwright/test';
import { dashboardBody } from './dashboard-body-helper';
import { forgeHealth } from './forge-health-helper';
import { countFields, navCountsFor } from './nav-counts-helper';
import { test } from './server-fixture';

// #1228: the Issues and Bots links are in the navigation only while they have
// something to show. Releases stays once its count is known (#8066). A count of null (not loaded yet) is not
// zero and the page you are on keeps its link. Pull requests follow the same
// rule (#1415); Branches always shows. A link whose count is not known yet is
// not drawn either (#4276), so the menu only grows as the counts arrive. The
// rule itself and what a snapshot without navCounts does to it are unit tests
// (nav-link-shown.test.ts); what stays is the page drawing the links.

function makePR(number: number, overrides: Record<string, unknown> = {}) {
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
    kind: 'regular',
    ...overrides,
  };
}

const release = makePR(10, {
  title: 'chore(main): release 1.0.0',
  author: 'release-please[bot]',
  kind: 'release',
});
const bot = makePR(20, {
  title: 'Bump foo from 1 to 2',
  author: 'dependabot',
  kind: 'dependency',
});

type Snapshot = { pullRequests: unknown[]; openIssueCount: number };

function mockDashboard(
  page: Page,
  state: Snapshot,
  options: { gate?: Promise<void> } = {},
) {
  return page.route(
    /\/api\/v1\/dashboard(\/refresh)?(\?.*)?$/,
    async (route: Route) => {
      if (options.gate) await options.gate;
      return route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify(
          dashboardBody({
            generatedAt: new Date().toISOString(),
            forges: [forgeHealth('github')],
            pullRequests: state.pullRequests,
            issues: [],
            openIssueCount: state.openIssueCount,
            ...countFields(
              navCountsFor(state.pullRequests, state.openIssueCount),
            ),
          }),
        ),
      });
    },
  );
}

// Delays of the timers the page arms, read back from the page: page.clock
// cannot say whether the poll timer exists yet. A runFor before it is armed
// moves the clock past a timer that does not exist, so a check that "no early
// read happens" would pass without testing anything. Call after
// page.clock.install(), so the wrapper sits over the fake setTimeout.
async function recordTimers(page: Page) {
  await page.addInitScript(() => {
    const armed: number[] = [];
    (window as unknown as { __armed: number[] }).__armed = armed;
    const setTimeoutWas = window.setTimeout.bind(window) as (
      fn: () => void,
      ms?: number,
      ...rest: unknown[]
    ) => number;
    window.setTimeout = ((
      fn: () => void,
      ms?: number,
      ...rest: unknown[]
    ): number => {
      armed.push(ms ?? 0);
      return setTimeoutWas(fn, ms, ...rest);
    }) as typeof window.setTimeout;
  });
}

// How many times the page has armed a timer of exactly this delay. The poll
// timer is matched by its own delay (the fallback, 30 s), since the page arms
// others before and around its first read: a 60 s presence heartbeat, a 20 s
// guard that aborts a read the server holds, and longer ones. Matching a range
// would be satisfied by the heartbeat alone, before the poll timer exists.
async function timersArmed(page: Page, delayMs: number) {
  const armed = await page.evaluate(
    () => (window as unknown as { __armed: number[] }).__armed,
  );
  return armed.filter((ms) => ms === delayMs).length;
}

const FALLBACK_POLL_MS = 30_000;

const header = (page: Page, href: string) =>
  page.locator(`header nav a[href="${href}"]`);
// The phone's tabs, and the rows of the More sheet beside them (#6170).
const tab = (page: Page, href: string) =>
  page.locator(`.bottom-nav a[href="${href}"], .more-sheet a[href="${href}"]`);
const TAGS = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'];
const LINKS = ['/issues.html', '/releases.html', '/bots.html'];
// The links that leave at zero. Releases stays once its count is known (#8066).
const QUIET_LINKS = ['/issues.html', '/bots.html'];
const RELEASES = '/releases.html';
const PULLS = '/pull-requests.html';

test.describe('empty pages leave the navigation (#1228)', () => {
  test.beforeEach(async ({ page }) => {
    // The live stream would push the server's own, newer snapshot over the
    // mock, and the page drops the older one as stale.
    await page.route('**/api/v1/dashboard/stream*', (route) => route.abort());
  });

  test('with nothing to show, the Pull requests link is gone too, from the header and the tab bar (#1415), with no axe violations at 390px', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await mockDashboard(page, { pullRequests: [], openIssueCount: 0 });
    await page.goto('/settings.html');
    await expect(header(page, PULLS)).toHaveCount(0);
    await expect(tab(page, PULLS)).toHaveCount(0);
    for (const href of QUIET_LINKS)
      await expect(header(page, href)).toHaveCount(0);
    // Releases stays at zero, in the header and in the phone's More sheet.
    await expect(header(page, RELEASES)).toHaveCount(1);
    await expect(tab(page, RELEASES)).toHaveCount(1);
    for (const href of ['/', '/insights.html'])
      await expect(header(page, href)).toHaveCount(1);
    for (const href of ['/', '/insights.html', '/settings.html'])
      await expect(tab(page, href)).toHaveCount(1);
    expect(
      (await new AxeBuilder({ page }).withTags(TAGS).analyze()).violations,
    ).toEqual([]);
  });

  test('with nothing to show, the three links are gone from the header and the tab bar, and Pull requests stays while it has one, with no axe violations and a tab bar that fits at 390px', async ({
    page,
  }) => {
    await mockDashboard(page, { pullRequests: [makePR(1)], openIssueCount: 0 });
    await page.goto('/settings.html');
    await expect(header(page, '/pull-requests.html')).toBeVisible();
    // Counts are known once the pull request badge has its number. One
    // category equal to the total draws that number once (#3489).
    await expect(
      header(page, '/pull-requests.html').locator('.nav-pills'),
    ).toHaveText('1');

    for (const href of QUIET_LINKS) {
      await expect(header(page, href)).toHaveCount(0);
      await expect(tab(page, href)).toHaveCount(0);
    }
    await expect(header(page, RELEASES)).toBeVisible();
    await expect(tab(page, RELEASES)).toHaveCount(1);
    for (const href of ['/', '/insights.html'])
      await expect(header(page, href)).toHaveCount(1);
    for (const href of ['/', '/insights.html', '/settings.html'])
      await expect(tab(page, href)).toHaveCount(1);
    await page.setViewportSize({ width: 390, height: 844 });
    expect(
      (await new AxeBuilder({ page }).withTags(TAGS).analyze()).violations,
    ).toEqual([]);

    const state: Snapshot = {
      pullRequests: [makePR(1), release, bot],
      openIssueCount: 2,
    };
    await mockDashboard(page, state);
    await page.goto('/settings.html');
    await expect(tab(page, '/bots.html')).toBeVisible();
    expect(
      (await new AxeBuilder({ page }).withTags(TAGS).analyze()).violations,
    ).toEqual([]);
    const inside = await page
      .locator('.bottom-nav .bottom-nav-link')
      .evaluateAll((els) =>
        els.every((el) => el.getBoundingClientRect().right <= innerWidth + 1),
      );
    expect(inside).toBe(true);
  });

  test('each link shows on its own count', async ({ page }) => {
    await mockDashboard(page, {
      pullRequests: [makePR(1), release],
      openIssueCount: 0,
    });
    await page.goto('/settings.html');
    await expect(header(page, '/releases.html')).toBeVisible();
    await expect(header(page, '/issues.html')).toHaveCount(0);
    await expect(header(page, '/bots.html')).toHaveCount(0);
    await expect(tab(page, '/releases.html')).toHaveCount(1);

    await mockDashboard(page, {
      pullRequests: [bot],
      openIssueCount: 3,
    });
    await page.goto('/insights.html');
    await expect(header(page, '/bots.html')).toBeVisible();
    await expect(header(page, '/issues.html')).toBeVisible();
    await expect(header(page, '/releases.html')).toBeVisible();
    await expect(
      header(page, '/releases.html').locator('.nav-pills'),
    ).toHaveCount(0);
  });

  for (const width of [390, 1280]) {
    test(`while the counts are not loaded the links are not drawn, and they come in only for a count above zero at ${width}px (#4276)`, async ({
      page,
    }) => {
      // The snapshot is held until the test lets it go, so the "not loaded yet"
      // moment lasts exactly as long as the assertions need.
      let open: () => void = () => {};
      const gate = new Promise<void>((resolve) => {
        open = resolve;
      });
      await page.setViewportSize({ width, height: 844 });
      await mockDashboard(
        page,
        { pullRequests: [makePR(1), release, bot], openIssueCount: 0 },
        { gate },
      );
      await page.goto('/settings.html');
      for (const href of [PULLS, ...LINKS]) {
        await expect(header(page, href)).toHaveCount(0);
        await expect(tab(page, href)).toHaveCount(0);
      }
      for (const href of ['/', '/insights.html'])
        await expect(header(page, href)).toHaveCount(1);

      open();
      await expect(header(page, PULLS)).toHaveCount(1);
      await expect(tab(page, PULLS)).toHaveCount(1);
      await expect(header(page, '/releases.html')).toHaveCount(1);
      await expect(header(page, '/bots.html')).toHaveCount(1);
      await expect(header(page, '/issues.html')).toHaveCount(0);
      await expect(tab(page, '/issues.html')).toHaveCount(0);
    });
  }

  test('a snapshot that fails at page load leaves the links out, and they arrive when a later read succeeds (#4276)', async ({
    page,
  }) => {
    await page.clock.install();
    let reads = 0;
    await page.route(/\/api\/v1\/dashboard(\?.*)?$/, (route: Route) => {
      reads++;
      if (reads === 1) return route.fulfill({ status: 500, body: '' });
      return route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify(
          dashboardBody({
            generatedAt: new Date().toISOString(),
            forges: [forgeHealth('github')],
            pullRequests: [makePR(1)],
            issues: [],
            openIssueCount: 0,
            ...countFields(navCountsFor([makePR(1)], 0)),
          }),
        ),
      });
    });
    await page.goto('/settings.html');
    await expect.poll(() => reads).toBeGreaterThan(0);
    await expect(header(page, PULLS)).toHaveCount(0);
    await expect(header(page, '/insights.html')).toHaveCount(1);

    await page.clock.runFor(31_000);
    await expect(header(page, PULLS)).toHaveCount(1);
  });

  test('after a failed first read the page reads again after the fallback delay and not before (#4453)', async ({
    page,
  }) => {
    await page.clock.install();
    await recordTimers(page);
    let reads = 0;
    await page.route(/\/api\/v1\/dashboard(\?.*)?$/, (route: Route) => {
      reads++;
      if (reads === 1) return route.fulfill({ status: 500, body: '' });
      return route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify(
          dashboardBody({
            generatedAt: new Date().toISOString(),
            forges: [forgeHealth('github')],
            pullRequests: [makePR(1)],
            issues: [],
            openIssueCount: 0,
            ...countFields(navCountsFor([makePR(1)], 0)),
          }),
        ),
      });
    });
    await page.goto('/settings.html');
    await expect
      .poll(async () => await timersArmed(page, FALLBACK_POLL_MS))
      .toBeGreaterThan(0);
    expect(reads).toBe(1);

    await page.clock.runFor(29_000);
    await page.waitForTimeout(300);
    expect(reads).toBe(1);

    await page.clock.runFor(2_000);
    await expect.poll(() => reads).toBe(2);
    await expect(header(page, PULLS)).toHaveCount(1);
  });

  test('advice under a second is ignored and the page reads at the fallback delay (#4453)', async ({
    page,
  }) => {
    await page.clock.install();
    await recordTimers(page);
    let reads = 0;
    await page.route(/\/api\/v1\/dashboard(\?.*)?$/, (route: Route) => {
      reads++;
      return route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify(
          dashboardBody({
            generatedAt: new Date().toISOString(),
            forges: [forgeHealth('github')],
            pullRequests: [makePR(1)],
            issues: [],
            openIssueCount: 0,
            readIntervalSeconds: 0.5,
            ...countFields(navCountsFor([makePR(1)], 0)),
          }),
        ),
      });
    });
    await page.goto('/settings.html');
    await expect(header(page, PULLS)).toHaveCount(1);
    await expect
      .poll(async () => await timersArmed(page, FALLBACK_POLL_MS))
      .toBeGreaterThan(0);
    expect(reads).toBe(1);

    await page.clock.runFor(29_000);
    await page.waitForTimeout(300);
    expect(reads).toBe(1);

    await page.clock.runFor(2_000);
    await expect.poll(() => reads).toBe(2);
  });

  test('the page you are on keeps its link at zero, marked current, and loses it when you leave', async ({
    page,
  }) => {
    await mockDashboard(page, { pullRequests: [makePR(1)], openIssueCount: 0 });
    await page.goto('/releases.html');
    await expect(
      header(page, '/pull-requests.html').locator('.nav-pills'),
    ).toHaveText('1');
    await expect(header(page, '/releases.html')).toHaveAttribute(
      'aria-current',
      'page',
    );
    await expect(page.locator('#pr-empty')).toBeVisible();

    await page.goto('/settings.html');
    await expect(
      header(page, '/pull-requests.html').locator('.nav-pills'),
    ).toHaveText('1');
    // Releases stays at zero, with no number (#8066).
    await expect(header(page, '/releases.html')).toHaveCount(1);
    await expect(
      header(page, '/releases.html').locator('.nav-pills'),
    ).toHaveCount(0);
  });

  test('the Pull requests page keeps its link at zero, marked current, and loses it when you leave (#1415)', async ({
    page,
  }) => {
    await mockDashboard(page, { pullRequests: [], openIssueCount: 0 });
    await page.goto('/pull-requests.html');
    await expect(header(page, PULLS)).toHaveAttribute('aria-current', 'page');
    await expect(tab(page, PULLS)).toHaveAttribute('aria-current', 'page');
    await expect(header(page, '/releases.html')).toHaveCount(1);

    await page.goto('/settings.html');
    await expect(header(page, PULLS)).toHaveCount(0);
  });

  test("the links stay out while the server's first refresh runs, even when the snapshot carries counts, and come in when it ends (#4318)", async ({
    page,
  }) => {
    await page.clock.install();
    let reads = 0;
    await page.route(/\/api\/v1\/dashboard(\?.*)?$/, (route: Route) => {
      reads++;
      return route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify(
          dashboardBody({
            generatedAt: new Date().toISOString(),
            forges: [forgeHealth('github')],
            pullRequests: [makePR(1)],
            issues: [],
            openIssueCount: 0,
            firstRefreshDone: reads > 1,
            ...countFields(navCountsFor([makePR(1)], 0)),
          }),
        ),
      });
    });
    await page.goto('/settings.html');
    await expect.poll(() => reads).toBeGreaterThan(0);
    await expect(header(page, PULLS)).toHaveCount(0);

    await page.clock.runFor(31_000);
    await expect(header(page, PULLS)).toHaveCount(1);
  });

  test("a list page keeps the links out too while the server's first refresh runs, even when the snapshot carries counts (#4365)", async ({
    page,
  }) => {
    await page.route(/\/api\/v1\/dashboard(\?.*)?$/, (route: Route) =>
      route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify(
          dashboardBody({
            generatedAt: new Date().toISOString(),
            forges: [forgeHealth('github')],
            pullRequests: [makePR(1)],
            issues: [],
            openIssueCount: 0,
            firstRefreshDone: false,
            ...countFields(navCountsFor([makePR(1)], 0)),
          }),
        ),
      }),
    );
    await page.goto('/releases.html');
    await expect(header(page, '/releases.html')).toHaveCount(1);
    await expect(header(page, PULLS)).toHaveCount(0);
  });

  test('a count that rises brings its number in without a reload, and Releases was there at zero (#8066)', async ({
    page,
  }) => {
    const state: Snapshot = { pullRequests: [makePR(1)], openIssueCount: 0 };
    await mockDashboard(page, state);
    await page.goto('/pull-requests.html');
    await expect(
      header(page, '/pull-requests.html').locator('.nav-pills'),
    ).toHaveText('1');
    await expect(header(page, '/releases.html')).toBeVisible();
    await expect(
      header(page, '/releases.html').locator('.nav-pills'),
    ).toHaveCount(0);

    state.pullRequests = [makePR(1), release];
    await page.locator('#force-refresh-button').click();
    await expect(
      header(page, '/releases.html').locator('.nav-pills'),
    ).toHaveText('1');
  });

  for (const width of [390, 1280]) {
    test(`the Pull requests link comes back without a reload when a pull request opens at ${width}px (#1415)`, async ({
      page,
    }) => {
      const state: Snapshot = { pullRequests: [], openIssueCount: 0 };
      // Answered reads, not requests sent: a request that is still waiting on
      // the mock has not seen any state yet.
      let answered = 0;
      let inFlight = 0;
      page.on('request', (request) => {
        if (/\/api\/v1\/dashboard(\?.*)?$/.test(request.url())) inFlight++;
      });
      const ended = (request: Request) => {
        if (/\/api\/v1\/dashboard(\?.*)?$/.test(request.url())) inFlight--;
      };
      page.on('requestfinished', ended);
      page.on('requestfailed', ended);
      page.on('response', (response) => {
        if (/\/api\/v1\/dashboard(\?.*)?$/.test(response.url())) answered++;
      });
      await page.setViewportSize({ width, height: 844 });
      await mockDashboard(page, state);
      await page.clock.install();
      await recordTimers(page);
      await page.goto('/settings.html');
      // No link is drawn before the first snapshot lands (#4276), so a count of
      // zero here proves nothing about whether the page has read yet. This wait
      // only guarantees the first answer has gone out, built from the empty
      // state, and nothing about the page having handled it.
      await expect.poll(() => answered).toBeGreaterThan(0);
      await expect(header(page, PULLS)).toHaveCount(0);
      // The page has handled it once the 30 s poll timer is armed.
      await expect
        .poll(async () => await timersArmed(page, FALLBACK_POLL_MS))
        .toBeGreaterThan(0);

      // The poll is not early: well inside the interval no second read is sent.
      await page.clock.runFor(25_000);
      await page.waitForTimeout(300);
      expect(answered).toBe(1);

      state.pullRequests = [makePR(1)];
      // At most two intervals, one at a time: a runFor that lands before the
      // timer is armed moves the clock past it for good, but a poll much slower
      // than 30 s must still fail here, so the steps are capped. A step only
      // runs once the last read is answered: a runFor over a read in flight
      // fires the page's 20 s abort guard and cancels it (#4362).
      let steps = 0;
      await expect
        .poll(async () => {
          if (steps < 2 && inFlight === 0) {
            steps++;
            await page.clock.runFor(31_000);
          }
          return answered;
        })
        .toBeGreaterThan(1);
      // The header nav is hidden below the tablet width and the tab bar takes
      // over, so each is checked in the DOM and the one on show for its look.
      await expect(header(page, PULLS)).toHaveCount(1);
      await expect(tab(page, PULLS)).toHaveCount(1);
      await expect(
        width < 768 ? tab(page, PULLS) : header(page, PULLS),
      ).toBeVisible();
    });
  }

  test('a page typed into the address bar with a count of zero still opens with its own empty state', async ({
    page,
  }) => {
    await mockDashboard(page, { pullRequests: [makePR(1)], openIssueCount: 0 });
    await page.goto('/bots.html');
    await expect(page.locator('#pr-empty')).toContainText(
      'No bot pull requests',
    );
    await page.goto('/issues.html');
    await expect(page.locator('#issue-empty')).toBeVisible();
  });

  test('the Pull requests page typed into the address bar with none open still opens with its own empty state (#1415)', async ({
    page,
  }) => {
    await mockDashboard(page, { pullRequests: [], openIssueCount: 0 });
    await page.goto('/pull-requests.html');
    await expect(page.locator('#pr-empty')).toContainText(
      'No open pull requests.',
    );
  });
});
