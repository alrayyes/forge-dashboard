import { expect, type Page, type Route } from '@playwright/test';
import { pullRequestDetailsBody } from './details-body-helper';
import { forgeHealth } from './forge-health-helper';
import { pickButton, pickPanel } from './label-filter-helper';
import {
  branchFields,
  countFields,
  draftFields,
  navCountsFor,
} from './nav-counts-helper';
import { routeImage } from './proxied-image';
import { test } from './server-fixture';

// Every avatar is one of two sizes, 24px on a row or in a filter choice and 32px
// in a comment, at every width the app is used at, and its ring survives forced
// colours. The size and ring of each part are pinned by component tests; only
// a real page at three widths shows a media query that resizes or hides one.
// Settings has no person or bot on it, only repository logos.
// https://github.com/alrayyes/forge-dashboard/issues/6856

const SIZES = [24, 32];
const WIDTHS = [1440, 768, 390];

const AVATAR = 'https://avatars.example.com/u/1';
const ART = Buffer.from(
  '<svg xmlns="http://www.w3.org/2000/svg" width="40" height="40"><circle cx="20" cy="20" r="20" fill="#2b2f36"/></svg>',
);

const who = ['claude', 'release-bot', 'alrayyes'];
const NO_REACTIONS = {
  thumbsUp: { count: 0, logins: [] },
  thumbsDown: { count: 0, logins: [] },
};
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

const DETAILS = pullRequestDetailsBody({
  description: {
    text: 'A change.',
    format: 'markdown',
    truncated: false,
    edited: false,
    reactions: NO_REACTIONS,
  },
  comments: who.map((login, i) => ({
    id: `c${i}`,
    author: { login, avatarUrl: AVATAR, url: `https://example.test/${login}` },
    createdAt: stamp(60),
    updatedAt: null,
    edited: false,
    text: 'Looks good.',
    format: 'markdown',
    truncated: false,
    reactions: NO_REACTIONS,
  })),
  commentCount: who.length,
  commentsTruncated: false,
  releaseNotes: null,
});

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
  await page.goto(path);
  await expect(page.locator(`${rows} > .row`)).not.toHaveCount(0);
}

// The width of every avatar that takes room on the page, picture or initial.
const drawn = (page: Page) =>
  page.evaluate(() =>
    [
      ...document.querySelectorAll<HTMLElement>(
        '.avatar-placeholder, .pick-avatar, .filer-avatar, .details-comment .avatar',
      ),
    ]
      .map((el) => el.getBoundingClientRect())
      .filter((r) => r.width > 0)
      .map((r) => [
        Math.round(r.width * 100) / 100,
        Math.round(r.height * 100) / 100,
      ]),
  );

const allSized = (sizes: (number | undefined)[][]) =>
  sizes.length > 0 &&
  sizes.every(([w, h]) => w === h && SIZES.includes(w as number));

for (const width of WIDTHS) {
  test(`Author filter avatars are 24px at ${width}px`, async ({ page }) => {
    await open(page, '/pull-requests.html', '#pr-rows', width);
    // On a phone the filters live in a sheet.
    if (width === 390) {
      await page.getByRole('button', { name: /^Filters/ }).click();
    }
    await pickButton(page, 'author').click();
    const pictures = pickPanel(page, 'author').locator('.pick-avatar');
    // The bot's pull request is on the Bots page.
    await expect(pictures).toHaveCount(who.length - 1);
    for (const picture of await pictures.all()) {
      await expect
        .poll(async () => {
          const box = await picture.boundingBox();
          return [box?.width, box?.height];
        })
        .toEqual([24, 24]);
    }
    // Two rings that touch read as one shape.
    const [first, second] = await Promise.all(
      (await pictures.all()).map((picture) => picture.boundingBox()),
    );
    expect(
      (second?.y ?? 0) - (first?.y ?? 0) - (first?.height ?? 0),
    ).toBeGreaterThanOrEqual(4);
  });

  test(`pull request dialog avatars are 24px or 32px at ${width}px`, async ({
    page,
  }) => {
    await page.route('**/api/v1/pull-requests/details*', (route: Route) =>
      route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify(DETAILS),
      }),
    );
    await open(page, '/pull-requests.html', '#pr-rows', width);
    await page
      .locator('#pr-rows')
      .getByRole('button', { name: /^#1 / })
      .click();
    const dialog = page.getByRole('dialog', { name: /^Pull request details/ });
    await expect(dialog.locator('img.avatar')).toHaveCount(who.length);
    // The rows behind the dialog are measured with it.
    await expect.poll(async () => allSized(await drawn(page))).toBe(true);
    const comment = await dialog.locator('img.avatar').first().boundingBox();
    expect([comment?.width, comment?.height]).toEqual([32, 32]);
  });
}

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
