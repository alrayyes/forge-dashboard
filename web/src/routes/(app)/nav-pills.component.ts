import { createRawSnippet, mount, unmount } from 'svelte';
import { beforeEach, vi } from 'vitest';
import { render } from 'vitest-browser-svelte';
import { firstRefresh } from '#lib/data/first-refresh.svelte.js';
import { body as releasesBody } from '#lib/data/releases-fixture.js';
import { clearNavCounts } from '#lib/nav-counts.svelte.js';
import {
  expect,
  type Page,
  type Route,
  test,
} from '#lib/page/pipeline-run-output-harness.js';
import capabilities from '../../../../tests/generated/forge-capabilities.json';
import { settingsSummaryBody } from '../../../../tests/settings-body-helper';
import Layout from './+layout.svelte';
import Branches from './+page.svelte';
import PullRequests from './pull-requests/+page.svelte';

// Every nav item shows how many items its page lists and how many of them are
// failing: a neutral total, then a red failed count with a warning glyph,
// shown only above zero. Design: docs/design/1315-nav-counts. The real layout
// is mounted over a stand-in server.
// https://github.com/alrayyes/forge-dashboard/issues/1315
//
// Moved from tests/nav-pills.spec.ts (#5931). What needs the built app stays
// there: the real server's counts, and the axe scan of the whole page.

// The layout tells the current page from SvelteKit's address, which nothing
// sets without its router.
const address = vi.hoisted(() => ({ path: '/settings.html' }));
vi.mock('$app/state', () => ({
  navigating: { to: null },
  page: {
    get url() {
      return new URL(address.path, window.location.origin);
    },
    params: {},
    route: { id: null },
  },
}));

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

const forges = () => [
  {
    forge: 'github',
    reachable: true,
    repoCount: 1,
    capabilities: { ...capabilities.forges.github },
  },
];

// The Main branches page with `total` rows, `failed` of them failing.
const mainBranches = ({ total, failed }: Pair) => ({
  generatedAt: new Date().toISOString(),
  forges: forges(),
  branches: Array.from({ length: total }, (_, i) => ({
    forge: 'github',
    fullName: `acme/repo-${i}`,
    url: `https://github.com/acme/repo-${i}`,
    branch: 'main',
    status: i < failed ? 'failed' : 'passed',
    commit: null,
    failingJobs: [],
    queuedOnly: false,
    finishedAt: null,
    durationSeconds: null,
    runUrl: '',
    checks: {
      passed: 0,
      skipped: 0,
      running: 0,
      waiting: 0,
      failed: 0,
      unknown: 0,
    },
    latestRelease: null,
    staleSince: null,
  })),
});

const part = ({ total, failed }: Pair) => ({
  total,
  failed,
  running: 0,
  queued: 0,
  passed: 0,
  cancelled: 0,
  noChecks: 0,
  awaitingApproval: 0,
  behindBase: 0,
  inConflict: 0,
});

// The Branches badge counts the main branch rows the snapshot carries, so the
// `branches` pair becomes that many rows rather than a number sent as is.
const snapshot = (
  { branches, pullRequests, issues, releases, bots }: Counts,
  readIntervalSeconds = 30,
) => ({
  generatedAt: new Date().toISOString(),
  forges: forges(),
  pullRequests: [],
  issues: [],
  openIssueCount: 0,
  repos: [],
  repoDefaults: { autoUpdateBranch: false, rebaseBots: false },
  pageAutoUpdate: { pullRequests: false, bots: false },
  hiddenDrafts: 0,
  hiddenDraftsByPage: { pullRequests: 0, releases: 0, bots: 0 },
  hiddenDraftsByKind: { regular: 0, release: 0, dependency: 0 },
  autoMerged: [],
  queuedActions: [],
  readIntervalSeconds,
  recentlyStarted: false,
  hideDependencyDashboard: true,
  ignoredTitlesSet: false,
  firstRefreshDone: true,
  mainBranches: mainBranches(branches),
  navCounts: {
    pullRequests: part(pullRequests),
    issues,
    releases: part(releases),
    bots: part(bots),
  },
  countsByKind: {
    regular: part(pullRequests),
    release: part(releases),
    dependency: part(bots),
    issues,
    leakedSecrets: 0,
    needsYou: { total: 0, urgent: 0, unread: [] },
  },
});

// What the layout asks for beside the snapshot.
const QUIET: Record<string, unknown> = {
  '/api/v1/auth/session': {
    kind: 'passkey',
    displayName: 'Somebody',
    username: 'somebody',
  },
  '/api/version': { version: 'dev', apiVersion: '1' },
  '/api/v1/settings/theme': { theme: '' },
  '/api/v1/settings/timezone': { timezone: '' },
  '/api/v1/settings/summary': settingsSummaryBody({}),
  '/api/v1/presence': { heartbeatSeconds: 60, idleAfterSeconds: 180 },
  '/api/v1/forge-notifications': { forgejo: 'off', notifications: [] },
};

// A stream that never connects: only reads bring numbers.
class SilentSource {
  static CONNECTING = 0;
  static OPEN = 1;
  static CLOSED = 2;
  readyState = 0;
  close() {}
  addEventListener() {}
  removeEventListener() {}
}

beforeEach(() => {
  Reflect.deleteProperty(document, 'hidden');
  window.EventSource = SilentSource as unknown as typeof EventSource;
  address.path = '/settings.html';
  clearNavCounts();
  firstRefresh.done = undefined;
  firstRefresh.settled = false;
  firstRefresh.waited = false;
  firstRefresh.startedAt = undefined;
});

// The answer changes with `state.counts`, so a test can say what a refresh
// finds.
async function serve(
  page: Page,
  state: { counts: Counts },
  { readIntervalSeconds = 30, onRead = () => {} } = {},
) {
  for (const [path, json] of Object.entries(QUIET))
    await page.route(`**${path}`, (route: Route) => route.fulfill({ json }));
  await page.route('**/api/v1/dashboard/stream/watch', (route: Route) =>
    route.fulfill({ status: 204 }),
  );
  const answer = (route: Route) => {
    onRead();
    return route.fulfill({
      json: snapshot(state.counts, readIntervalSeconds),
    });
  };
  await page.route('**/api/v1/dashboard', answer);
  await page.route('**/api/v1/dashboard/refresh', answer);
}

// A page load: the layout at this address, around the real page where the test
// is about that page's own reads.
async function open(path: string) {
  address.path = path;
  const View =
    path === '/'
      ? Branches
      : path === '/pull-requests.html'
        ? PullRequests
        : null;
  await render(Layout, {
    children: createRawSnippet(() => ({
      render: () => '<div></div>',
      setup: (target) => {
        if (!View) return;
        const app = mount(View, { target });
        return () => {
          void unmount(app);
        };
      },
    })),
  });
  await document.fonts.ready;
}

const header = (page: Page, href: string) =>
  page.locator(`.app-nav a[href="${href}"]`);
const tab = (page: Page, href: string) =>
  page.locator(`.bottom-nav a[href="${href}"]`);

// One entry per failed pill: how many warning glyphs it carries.
const glyphs = (pills: HTMLElement[]) =>
  pills.map((p) => p.querySelectorAll('svg[aria-hidden="true"]').length);

const overflow = () =>
  document.documentElement.scrollWidth - document.documentElement.clientWidth;

test.describe('nav counts: a total and a red failed count (#1315)', () => {
  test('Branches shows the total and a red failed count, and says both in its name', async ({
    page,
  }) => {
    await serve(page, { counts: MIXED });
    await open('/settings.html');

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
    await open('/settings.html');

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
    await open('/settings.html');

    const link = header(page, '/issues.html');
    await expect(link.locator('.nav-total')).toHaveText('9');
    await expect(link.locator('.nav-failed')).toHaveCount(0);
    await expect(link).toHaveAccessibleName('9, Issues, 9 total');
  });

  test('nothing failing shows no red number, and no empty pill', async ({
    page,
  }) => {
    await serve(page, { counts: CLEAN });
    await open('/settings.html');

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
    await open('/settings.html');

    // The counts are in: the zero below is not just a read still in flight.
    await expect(
      header(page, '/pull-requests.html').locator('.nav-total'),
    ).toHaveText('24');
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
    await open('/settings.html');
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
    await open('/settings.html');

    const failed = page.locator('.app-nav .nav-failed');
    await expect(failed).toHaveCount(3);
    expect(await failed.evaluateAll(glyphs)).toEqual([1, 1, 1]);
  });

  test('a refresh changes the numbers without a reload', async ({ page }) => {
    const state = { counts: MIXED };
    await serve(page, state);
    await open('/pull-requests.html');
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
      await open(path);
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
    // The snapshot goes on saying 3, so only the page's own read can say 5.
    let rows = MIXED.branches;
    await page.clock.install();
    await serve(page, { counts: MIXED });
    // The page's own read is what the pill follows on this page.
    await page.route('**/api/v1/main-branches', (route: Route) =>
      route.fulfill({ json: mainBranches(rows) }),
    );
    // Cards of this page that read their own routes: nothing to list.
    await page.route('**/api/v1/releases', (route: Route) =>
      route.fulfill({ json: releasesBody([]) }),
    );
    await open('/');
    await expect(header(page, '/').locator('.nav-failed')).toHaveText('3');

    rows = { total: 12, failed: 5 };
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
    await serve(page, state, { onRead: () => reads++ });
    await open('/settings.html');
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
    await serve(
      page,
      { counts: MIXED },
      { readIntervalSeconds: 600, onRead: () => reads++ },
    );
    await open('/pull-requests.html');
    await expect(header(page, '/').locator('.nav-failed')).toHaveText('3');

    await page.clock.runFor(95_000);

    // The page's one read, and none from the layout: the server advises ten
    // minutes here, so neither is due again.
    expect(reads).toBe(1);
  });

  test('a three-digit total with a failed count fits the bar without clipping', async ({
    page,
  }) => {
    await serve(page, {
      counts: { ...MIXED, pullRequests: { total: 128, failed: 24 } },
    });
    await page.setViewportSize({ width: 1280, height: 800 });
    await open('/settings.html');

    await expect(header(page, '/bots.html').locator('.nav-failed')).toHaveText(
      '1',
    );
    expect(overflow()).toBeLessThanOrEqual(0);
    await expect(
      header(page, '/pull-requests.html').locator('.nav-total'),
    ).toHaveText('128');
  });

  test('the header stays inside a 768px window', async ({ page }) => {
    await serve(page, { counts: MIXED });
    await page.setViewportSize({ width: 768, height: 800 });
    await open('/settings.html');

    await expect(header(page, '/bots.html').locator('.nav-failed')).toHaveText(
      '1',
    );
    expect(overflow()).toBeLessThanOrEqual(0);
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
    await open('/settings.html');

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
    const icon = await branches.locator(':scope > svg').boundingBox();
    expect((pills?.y ?? 0) + (pills?.height ?? 0)).toBeLessThanOrEqual(
      icon?.y ?? 0,
    );

    const bar = await page.locator('.bottom-nav').boundingBox();
    for (const t of page.locator('.bottom-nav a').all()) {
      const box = t.getBoundingClientRect();
      expect(box?.x ?? -1).toBeGreaterThanOrEqual(0);
      expect((box?.x ?? 999) + (box?.width ?? 999)).toBeLessThanOrEqual(
        (bar?.width ?? 0) + 0.5,
      );
      expect(box?.height).toBeGreaterThanOrEqual(44);
    }

    // The wording for each combination of counts is proved in
    // web/src/lib/shell/nav-labels.test.ts; this only checks each tab is wired to it.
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
    await open('/settings.html');
    await expect(page.locator('.bottom-nav .nav-failed').first()).toBeVisible();

    const spills = await page.locator('.bottom-nav a').evaluateAll((links) =>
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
    await open('/settings.html');

    const failed = page.locator('.bottom-nav .nav-failed');
    await expect(failed).toHaveCount(3);
    expect(await failed.evaluateAll(glyphs)).toEqual([1, 1, 1]);
  });
});
