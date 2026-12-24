import { expect, type Page, type Route } from '@playwright/test';
import { forgeHealth } from './forge-health-helper';
import {
  branchFields,
  countFields,
  draftFields,
  navCountsFor,
} from './nav-counts-helper';
import { routeImage } from './proxied-image';
import { test } from './server-fixture';

// Every avatar on a list is one of two sizes, 24px on a row and 32px in a
// dialog, at every width the app is used at, and its ring survives forced
// colours. The size and ring on one row are pinned by a component test; only
// a real page at three widths shows a media query that resizes or hides one.
// https://github.com/alrayyes/forge-dashboard/issues/6856

const SIZES = [24, 32];
const WIDTHS = [1440, 768, 390];

const AVATAR = 'https://avatars.example.com/u/1';
const ART = Buffer.from(
  '<svg xmlns="http://www.w3.org/2000/svg" width="40" height="40"><circle cx="20" cy="20" r="20" fill="#2b2f36"/></svg>',
);

const who = ['claude', 'release-bot', 'alrayyes'];
const stamp = (n: number) => new Date(Date.now() - n * 1000).toISOString();

const PRS = who.map((author, i) => ({
  forge: 'github',
  repo: 'alrayyes/app',
  number: i + 1,
  title: `Pull request ${i + 1}`,
  url: `https://example.test/alrayyes/app/pull/${i + 1}`,
  author,
  authorUrl: `https://example.test/${author}`,
  authorAvatarUrl: i === 2 ? '' : AVATAR,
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
  createdAt: stamp(100),
  updatedAt: stamp(i),
  mergeStatus: 'mergeable',
  kind: i === 1 ? 'dependency' : 'regular',
  behind: false,
  editedByOthers: false,
  headSha: 'abc1234',
  baseBranch: 'main',
  headBranch: `branch-${i}`,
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
}));

const ISSUES = who.map((author, i) => ({
  forge: 'github',
  repo: 'alrayyes/app',
  number: i + 10,
  title: `Issue ${i + 10}`,
  url: `https://example.test/alrayyes/app/issues/${i + 10}`,
  author,
  authorUrl: `https://example.test/${author}`,
  authorAvatarUrl: i === 2 ? '' : AVATAR,
  labels: [],
  milestone: null,
  housekeeping: false,
  linkedPullRequests: [],
  mentionedByPullRequests: [],
  referencedByPullRequests: [],
  shippedIn: [],
  createdAt: stamp(100),
  updatedAt: stamp(i),
}));

async function open(page: Page, path: string, rows: string, width: number) {
  await page.setViewportSize({ width, height: 900 });
  await routeImage(page, AVATAR, (route: Route) =>
    route.fulfill({ status: 200, contentType: 'image/svg+xml', body: ART }),
  );
  await page.route('**/api/v1/dashboard/stream*', (r: Route) => r.abort());
  await page.route('**/api/v1/dashboard*', (route: Route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        generatedAt: new Date().toISOString(),
        forges: [forgeHealth('github')],
        pullRequests: PRS,
        issues: ISSUES,
        openIssueCount: ISSUES.length,
        ...countFields(navCountsFor(PRS, ISSUES.length)),
        repos: [],
        hiddenDrafts: 0,
        repoDefaults: { autoUpdateBranch: false, rebaseBots: false },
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
  await page.goto(path);
  await expect(page.locator(`${rows} > .row`)).not.toHaveCount(0);
}

// The width of every avatar that takes room on the page, picture or initial.
const drawn = (page: Page) =>
  page.evaluate(() =>
    [...document.querySelectorAll<HTMLElement>('.avatar-placeholder')]
      .map((el) => el.getBoundingClientRect())
      .filter((r) => r.width > 0)
      .map((r) => [
        Math.round(r.width * 100) / 100,
        Math.round(r.height * 100) / 100,
      ]),
  );

for (const [path, rows] of [
  ['/pull-requests.html', '#pr-rows'],
  ['/bots.html', '#pr-rows'],
  ['/issues.html', '#issue-rows'],
] as const) {
  for (const width of WIDTHS) {
    test(`${path} avatars are 24px or 32px at ${width}px`, async ({ page }) => {
      await open(page, path, rows, width);
      // At 768px and below a list may hide the author cell; wide enough, it
      // must draw some, or the check below would pass on nothing.
      if (width === 1440) {
        await expect
          .poll(async () => (await drawn(page)).length)
          .toBeGreaterThan(0);
      }
      await expect
        .poll(async () =>
          (await drawn(page)).every(
            ([w, h]) => w === h && SIZES.includes(w as number),
          ),
        )
        .toBe(true);
    });
  }

  test(`${path} avatars keep a drawn ring in forced colours`, async ({
    page,
  }) => {
    await page.emulateMedia({ forcedColors: 'active' });
    await open(page, path, rows, 1440);
    const img = page.locator(`${rows} .author-avatar img`).first();
    await expect(img).toBeVisible();
    const ring = await img.evaluate((el) => {
      const probe = document.body.appendChild(document.createElement('i'));
      probe.style.color = 'CanvasText';
      const text = getComputedStyle(probe).color;
      probe.remove();
      const s = getComputedStyle(el);
      return {
        width: s.borderTopWidth,
        style: s.borderTopStyle,
        colour: s.borderTopColor,
        text,
      };
    });
    expect([ring.width, ring.style]).toEqual(['1px', 'solid']);
    expect(ring.colour).toBe(ring.text);
  });
}
