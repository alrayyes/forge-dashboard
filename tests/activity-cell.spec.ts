import { expect, type Page, type Route } from '@playwright/test';
import { forgeHealth } from './forge-health-helper';
import {
  branchFields,
  countFields,
  draftFields,
  navCountsFor,
} from './nav-counts-helper';
import { test } from './server-fixture';

// Pull requests, Bots and Issues rows show who it is from and one dated line
// in one narrow Activity cell, where the author, Created and Updated were three
// cells. https://github.com/alrayyes/forge-dashboard/issues/5868
// The cell's layout, keyboard, hover and axe checks are in
// web/src/lib/features/rows/activity-cell.component.ts (#5931). What is left
// needs the live page.

const ago = (seconds: number) =>
  new Date(Date.now() - seconds * 1000).toISOString();

const LONG =
  'Keep the title wide: a long pull request title that has to be cut or wrapped somewhere along the row';

function pr(number: number, over: Record<string, unknown> = {}) {
  return {
    forge: 'github',
    repo: 'alrayyes/app',
    number,
    title: number === 1 ? LONG : `Pull request ${number}`,
    url: `https://example.test/alrayyes/app/pull/${number}`,
    author: 'demo-user',
    authorUrl: 'https://example.test/demo-user',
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
    createdAt: ago(3 * 86400),
    updatedAt: ago(6 * 60),
    mergeStatus: 'mergeable',
    kind: 'regular',
    authorAvatarUrl: '',
    behind: false,
    editedByOthers: false,
    headSha: 'abc1234',
    baseBranch: 'main',
    headBranch: `branch-${number}`,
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
    ...over,
  };
}

const PULLS = [
  pr(1),
  pr(2),
  pr(3, {
    author: 'dependabot[bot]',
    authorUrl: 'https://example.test/apps/dependabot',
    kind: 'dependency',
    title: 'Bump left-pad from 1.0.0 to 1.0.1',
  }),
];

const ISSUES = [
  {
    forge: 'github',
    repo: 'alrayyes/app',
    number: 9,
    title: LONG,
    url: 'https://example.test/alrayyes/app/issues/9',
    author: 'demo-user',
    authorUrl: 'https://example.test/demo-user',
    authorAvatarUrl: '',
    labels: [],
    milestone: null,
    housekeeping: false,
    linkedPullRequests: [],
    mentionedByPullRequests: [],
    referencedByPullRequests: [],
    shippedIn: [],
    createdAt: ago(3 * 86400),
    updatedAt: ago(6 * 60),
  },
];

async function open(page: Page, url: string, width: number) {
  await page.setViewportSize({ width, height: 900 });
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
        pullRequests: PULLS,
        issues: ISSUES,
        openIssueCount: ISSUES.length,
        ...countFields(navCountsFor(PULLS, ISSUES.length)),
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
  await page.goto(url);
}

const LISTS = [
  { name: 'Pull requests', url: '/pull-requests.html', rows: '#pr-rows' },
  { name: 'Bots', url: '/bots.html', rows: '#pr-rows' },
  { name: 'Issues', url: '/issues.html', rows: '#issue-rows' },
];

test('the line says updated by default and opened when sorted by Created', async ({
  page,
}) => {
  await open(page, '/pull-requests.html', 1280);
  const when = page
    .locator('#pr-rows > .row')
    .first()
    .locator('.activity-when');
  await expect(when).toContainText('updated 6m ago');
  const updated = await when.locator('time').getAttribute('datetime');
  expect(Date.now() - Date.parse(updated ?? '')).toBeLessThan(10 * 60_000);

  await page.locator('#pr-sort-select').selectOption('created');
  await expect(when).toContainText('opened 3d ago');
  await expect(when.locator('time')).toHaveAttribute('datetime', /.+/);
  const opened = await when.locator('time').getAttribute('datetime');
  expect(Date.now() - Date.parse(opened ?? '')).toBeGreaterThan(2 * 86_400_000);
});

// The component test draws the board around the rows itself, so each page's own
// board is checked once: its last row's tip is not clipped, on a phone.
for (const list of LISTS) {
  test(`${list.name}: the page's board shows the last row's date tip whole`, async ({
    page,
  }) => {
    await open(page, list.url, 390);
    const host = page
      .locator(`${list.rows} > .row`)
      .last()
      .locator('.when-tip-host');
    const tip = host.locator('.when-tip');
    await host.scrollIntoViewIfNeeded();
    await host.hover();
    await expect(tip).toBeVisible();

    const hits = await tip.evaluate((el) => {
      const r = el.getBoundingClientRect();
      return [0.05, 0.5, 0.95].flatMap((fx) =>
        [0.1, 0.5, 0.9].map((fy) => {
          const at = document.elementFromPoint(
            r.left + r.width * fx,
            r.top + r.height * fy,
          );
          return !!at && (at === el || el.contains(at));
        }),
      );
    });
    expect(hits).toEqual(Array(9).fill(true));
  });
}
