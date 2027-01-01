import AxeBuilder from '@axe-core/playwright';
import { expect, type Locator, type Page, type Route } from '@playwright/test';
import { forgeHealth } from './forge-health-helper';
import {
  branchFields,
  countFields,
  draftFields,
  navCountsFor,
} from './nav-counts-helper';
import { test } from './server-fixture';

// A tooltip a finger opens stays after the finger lifts, closes four seconds
// after the last touch, and closes at once on a tap outside it, a scroll or
// Escape (#8308). Touch browsers keep :hover after a tap, so only the browser
// shows whether a stuck :hover keeps a tip open. The timer and the registry are
// in web/src/lib/ui/touch-tip.test.ts; what needs a page is that every family of
// tip is wired to them and its CSS follows. The clock is the page's own, so
// four seconds cost no wait.
// https://github.com/alrayyes/forge-dashboard/issues/8308

// A phone: isMobile makes the browser answer (hover: none), so the
// `@media (hover: hover)` gating in style.css is really exercised, and
// `hybrid` below drops it for a laptop with a touch screen.
test.use({
  hasTouch: true,
  isMobile: true,
  viewport: { width: 390, height: 844 },
});

const AXE_TAGS = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'];

const touch = (target: Locator, type: string, bubbles = true): Promise<void> =>
  target.evaluate(
    (el, init) => {
      el.dispatchEvent(
        new PointerEvent(init.type, {
          pointerType: 'touch',
          pointerId: 7,
          isPrimary: true,
          bubbles: init.bubbles,
        }),
      );
    },
    { type, bubbles },
  );

// A finger arriving on a tip's control and lifting off it again.
async function swipeOnto(target: Locator) {
  await touch(target, 'pointerover');
  await touch(target, 'pointerdown');
  await touch(target, 'pointerup');
  await touch(target, 'pointerleave', false);
}

interface Family {
  name: string;
  open: (page: Page) => Promise<void>;
  host: (page: Page) => Locator;
  shown: (host: Locator) => Promise<boolean>;
}

const ago = (ms: number) => new Date(Date.now() - ms).toISOString();

function pr(overrides: Record<string, unknown> = {}) {
  return {
    forge: 'github',
    repo: 'alrayyes/forge-dashboard',
    number: 42,
    title: 'A pull request',
    url: 'https://example.test/alrayyes/forge-dashboard/pull/42',
    author: 'claude',
    authorUrl: 'https://example.test/claude',
    authorAvatarUrl: '',
    draft: false,
    ci: 'success',
    checks: {
      passed: 4,
      running: 0,
      waiting: 0,
      failed: 0,
      skipped: 0,
      unknown: 0,
    },
    labels: [],
    createdAt: ago(3 * 86400_000),
    updatedAt: ago(6 * 60_000),
    mergeStatus: 'mergeable',
    kind: 'regular',
    behind: false,
    editedByOthers: false,
    headSha: 'abc1234',
    baseBranch: 'main',
    headBranch: 'feature',
    crossRepository: false,
    stack: null,
    stackedOn: null,
    stackChildren: [],
    requestedReviewerLogins: [],
    reviewComments: 0,
    conversationComments: 0,
    closesIssues: [],
    refsIssues: [],
    shippedIn: [],
    mentionsIssues: [],
    unresolvedThreads: null,
    awaitingWorkflowApproval: false,
    runAwaitingApproval: 'not_waiting',
    checksIncomplete: false,
    reviewRequestedFromMe: false,
    empty: false,
    allowedActions: [],
    status: null,
    readyToMerge: false,
    failingCi: false,
    outOfDate: false,
    greenBehindBase: false,
    navBehind: false,
    navConflict: false,
    needsReview: false,
    autoUpdate: { enabled: false, source: 'repo', unavailable: null },
    ...overrides,
  };
}

async function serve(
  page: Page,
  body: { pullRequests?: Record<string, unknown>[]; repos?: unknown[] },
) {
  const pullRequests = body.pullRequests ?? [];
  await page.clock.install();
  await page.route('**/api/v1/dashboard/stream*', (route: Route) =>
    route.abort(),
  );
  await page.route('**/api/v1/dashboard*', (route: Route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        generatedAt: new Date().toISOString(),
        forges: [forgeHealth('github')],
        pullRequests,
        issues: [],
        openIssueCount: 0,
        ...countFields(navCountsFor(pullRequests, 0)),
        repos: body.repos ?? [],
        hiddenDrafts: 0,
        repoDefaults: { autoUpdateBranch: false, rebaseBots: false },
        pageAutoUpdate: { pullRequests: false, bots: false },
        ...draftFields({ pullRequests: 0, releases: 0, bots: 0 }),
        ...branchFields({
          generatedAt: new Date().toISOString(),
          forges: [],
          branches: [],
        }),
        autoMerged: [],
        queuedActions: [],
        readIntervalSeconds: 60,
        recentlyStarted: false,
        hideDependencyDashboard: false,
        ignoredTitlesSet: false,
        firstRefreshDone: true,
      }),
    }),
  );
}

const shownAttr = (host: Locator) =>
  host.evaluate((el) => el.hasAttribute('data-tip-shown'));

const families: Family[] = [
  {
    name: 'repo control (Settings, Repositories)',
    open: async (page) => {
      await serve(page, {
        repos: [
          {
            forge: 'github',
            fullName: 'owner/app',
            url: 'https://example.test/owner/app',
            hasWebhook: true,
            canManageWebhooks: true,
            ignored: false,
            ignoredPRs: false,
            ignoredIssues: false,
            autoUpdateBranch: false,
            rebaseBots: false,
            autoUpdateBranchOwn: false,
            rebaseBotsOwn: false,
          },
        ],
      });
      await page.goto('/settings.html#repositories');
      await page.locator('#repositories-rows tr').first().waitFor();
    },
    host: (page) => page.locator('#repositories-rows .repo-control').first(),
    shown: (host) =>
      host.evaluate((el) => {
        const tip = getComputedStyle(el, '::after');
        return tip.visibility === 'visible' && tip.opacity === '1';
      }),
  },
  {
    name: 'wait chip',
    open: async (page) => {
      const at = Date.now();
      await serve(page, {
        pullRequests: [
          pr({
            author: 'dependabot[bot]',
            kind: 'dependency',
            behind: true,
            mergeStatus: 'blocked',
            botRequest: {
              bot: 'dependabot',
              action: 'rebase',
              phase: 'queued',
              requestedAt: new Date(at).toISOString(),
              expiresAt: new Date(at + 5 * 60_000).toISOString(),
            },
          }),
        ],
      });
      await page.goto('/bots.html');
      await page.locator('#pr-rows .wait-chip').waitFor();
    },
    host: (page) => page.locator('#pr-rows .wait-chip').first(),
    shown: (host) =>
      host
        .locator('.wait-chip-tip')
        .evaluate((el) => getComputedStyle(el).opacity === '1'),
  },
  {
    name: 'comment pill',
    open: async (page) => {
      await serve(page, {
        pullRequests: [pr({ reviewComments: 7, unresolvedThreads: 2 })],
      });
      await page.goto('/pull-requests.html');
      await page.locator('#pr-rows .review-pill').waitFor();
    },
    host: (page) => page.locator('#pr-rows .pill-tip-host').first(),
    shown: shownAttr,
  },
  {
    name: 'activity date',
    open: async (page) => {
      await serve(page, { pullRequests: [pr()] });
      await page.goto('/pull-requests.html');
      await page.locator('#pr-rows .when-tip-host').first().waitFor();
    },
    host: (page) => page.locator('#pr-rows .when-tip-host').first(),
    shown: shownAttr,
  },
  {
    name: 'Insights chart label',
    open: async (page) => {
      await serve(page, {
        pullRequests: [
          pr({ number: 1 }),
          pr({ number: 2 }),
          pr({ number: 3, repo: 'alrayyes/other' }),
        ],
      });
      await page.goto('/insights.html#pull-requests');
      await page.locator('#repo-pr-ranking [data-chart-row]').first().waitFor();
    },
    host: (page) => page.locator('#repo-pr-ranking [data-chart-row]').first(),
    shown: (host) => host.evaluate((el) => el.hasAttribute('data-active')),
  },
];

for (const family of families) {
  test.describe(family.name, () => {
    test.beforeEach(async ({ page }) => {
      await family.open(page);
    });

    test('stays after the finger lifts, and closes four seconds after the last touch', async ({
      page,
    }) => {
      const host = family.host(page);
      expect(await family.shown(host)).toBe(false);

      // axe runs first, on the real clock it needs. A finger held down has no
      // timer to run out meanwhile.
      await touch(host, 'pointerover');
      await touch(host, 'pointerdown');
      await expect.poll(() => family.shown(host)).toBe(true);
      const results = await new AxeBuilder({ page })
        .withTags(AXE_TAGS)
        .analyze();
      expect(results.violations).toEqual([]);
      expect(await family.shown(host)).toBe(true);

      // An installed clock still runs on in real time, which would eat the
      // 100ms between a fast-forward and the four seconds. Paused, only the
      // fast-forwards below move it. The pause has to be in the future.
      const now = await page.evaluate(() => Date.now());
      await page.clock.pauseAt(now + 10_000);
      await touch(host, 'pointerup');
      await touch(host, 'pointerleave', false);
      // Lifting off and leaving did not close it, and a stuck :hover does not
      // hold it open past the time.
      await page.clock.fastForward(3900);
      expect(await family.shown(host)).toBe(true);

      // Another touch starts the four seconds again.
      await touch(host, 'pointermove');
      await page.clock.fastForward(3900);
      expect(await family.shown(host)).toBe(true);
      await page.clock.fastForward(200);
      await expect.poll(() => family.shown(host)).toBe(false);
    });

    test('closes at once on a tap elsewhere, a scroll and Escape', async ({
      page,
    }) => {
      const host = family.host(page);
      const open = async () => {
        await swipeOnto(host);
        await expect.poll(() => family.shown(host)).toBe(true);
      };

      await open();
      await touch(page.locator('body'), 'pointerdown');
      await expect.poll(() => family.shown(host)).toBe(false);

      await open();
      await page.evaluate(() => document.dispatchEvent(new Event('scroll')));
      await expect.poll(() => family.shown(host)).toBe(false);

      await open();
      await page.keyboard.press('Escape');
      await expect.poll(() => family.shown(host)).toBe(false);
    });
  });
}

const tappable = families.filter(
  (f) => f.name.startsWith('repo control') || f.name === 'wait chip',
);

test.describe('a real tap', () => {
  test('on a date opens its tip, and the browser keeping :hover does not keep it open', async ({
    page,
  }) => {
    await serve(page, { pullRequests: [pr()] });
    await page.goto('/pull-requests.html');
    const host = page.locator('#pr-rows .when-tip-host').first();
    await host.tap();
    await expect(host).toHaveAttribute('data-tip-shown', '');
    await page.clock.fastForward(4100);
    await expect(host).not.toHaveAttribute('data-tip-shown');
  });

  for (const family of tappable) {
    test(`on the ${family.name} opens its tip and the stuck :hover does not keep it open`, async ({
      page,
    }) => {
      await family.open(page);
      const host = family.host(page);
      await host.tap();
      await expect.poll(() => family.shown(host)).toBe(true);
      await page.clock.fastForward(4100);
      await expect.poll(() => family.shown(host)).toBe(false);
    });
  }
});

// A laptop with a touch screen and a mouse: (hover: hover) holds and the mouse
// leaves :hover on the host, as a browser's stuck :hover does after a tap. The
// timer still closes the tip, and the mouse gets it back once it has left and
// comes again.
test.describe('hybrid device', () => {
  test.use({ isMobile: false, hasTouch: false });

  for (const family of tappable) {
    test(`the ${family.name} tip is there again for a mouse once the timer closed it`, async ({
      page,
    }) => {
      await family.open(page);
      const host = family.host(page);
      // The mouse only reaches what the viewport shows.
      await host.scrollIntoViewIfNeeded();
      const box = await host.boundingBox();
      if (!box) throw new Error('no box');
      const [x, y] = [box.x + box.width / 2, box.y + box.height / 2];

      await page.mouse.move(x, y);
      await expect.poll(() => family.shown(host)).toBe(true);
      await touch(host, 'pointerover');
      await touch(host, 'pointerup');
      await page.clock.fastForward(4100);
      // The mouse is still on it, and the tip is closed all the same.
      await expect.poll(() => family.shown(host)).toBe(false);

      await page.mouse.move(2, 2);
      await page.mouse.move(x, y);
      await expect.poll(() => family.shown(host)).toBe(true);
    });
  }
});
