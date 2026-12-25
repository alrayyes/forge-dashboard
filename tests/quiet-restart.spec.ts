import AxeBuilder from '@axe-core/playwright';
import { expect, type Page, type Route } from '@playwright/test';
import { forgeHealth } from './forge-health-helper';
import { countFields, navCountsFor } from './nav-counts-helper';
import { test } from './server-fixture';

// #5995: a restart whose saved rows are only moments old leaves the board
// looking normal. Older saved rows keep the "Starting up" wording, and a forge
// that has been asked and missed keeps the unreachable one.

const WHY =
  "Showing data. The forge isn't answering yet, so this may be an earlier answer, and no action can run until it does.";
const STALE = { code: 'forge_unreachable', message: WHY };

const ago = (minutes: number) =>
  new Date(Date.now() - minutes * 60_000).toISOString();
const saved = (minutes: number) =>
  forgeHealth('github', {
    reachable: false,
    starting: true,
    cause: 'starting',
    staleSince: ago(minutes),
  });
const outage = (minutes: number) =>
  forgeHealth('github', {
    reachable: false,
    errorKind: 'unreachable',
    error: 'timeout',
    staleSince: ago(minutes),
  });
const up = () => forgeHealth('github');

// Every field the schema requires (api/openapi.yaml, PullRequest).
const pr = (n: number, over: Record<string, unknown> = {}) => ({
  forge: 'github',
  repo: 'alrayyes/demo',
  number: n,
  title: `Pull request ${n}`,
  url: `https://example.com/${n}`,
  author: 'claude',
  authorAvatarUrl: '',
  authorUrl: '',
  draft: false,
  labels: [],
  createdAt: new Date().toISOString(),
  updatedAt: new Date(Date.now() - n * 1000).toISOString(),
  ci: 'success',
  checks: {
    passed: 1,
    running: 0,
    waiting: 0,
    failed: 0,
    skipped: 0,
    unknown: 0,
  },
  mergeStatus: 'blocked',
  behind: false,
  editedByOthers: false,
  headSha: `sha${n}`,
  kind: 'regular',
  baseBranch: 'main',
  headBranch: `branch-${n}`,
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
});
const heldRow = (n: number) =>
  pr(n, {
    status: STALE,
    allowedActions: [{ action: 'merge', blocked: STALE }],
  });

type State = { forges: unknown[]; prs: unknown[] };

async function open(page: Page, state: State) {
  // The rest of the body is the server's own, so it matches the spec. Read
  // once, before the page exists: a handler that fetched and read it per
  // request could still be reading when the test ended and the context closed,
  // and Playwright then threw "Response has been disposed" into the test.
  const dashboard = await page.request.get('/api/v1/dashboard');
  expect(dashboard.ok()).toBe(true);
  const base = await dashboard.json();
  await page.route(
    /\/api\/v1\/dashboard(\/refresh|\/stream)?(\?.*)?$/,
    (route: Route) => {
      if (route.request().url().includes('/stream')) return route.abort();
      return route.fulfill({
        json: {
          ...base,
          generatedAt: new Date().toISOString(),
          readIntervalSeconds: 1,
          forges: state.forges,
          pullRequests: state.prs,
          issues: [],
          repos: [],
          hiddenDrafts: 0,
          repoDefaults: { autoUpdateBranch: false, rebaseBots: false },
          pageAutoUpdate: { pullRequests: false, bots: false },
          firstRefreshDone: true,
          recentlyStarted: false,
          ...countFields(navCountsFor(state.prs, 0)),
        },
      });
    },
  );
  await page.goto('/pull-requests.html');
  await expect(page.locator('#pr-rows .row')).toHaveCount(state.prs.length);
}

async function expectAxeClean(page: Page) {
  const results = await new AxeBuilder({ page })
    .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
    .analyze();
  expect(results.violations).toEqual([]);
}

async function expectNoStartingUp(page: Page) {
  await expect(page.locator('#forge-health .forge-health')).toHaveCount(0);
  await expect(page.locator('#forge-health')).not.toContainText(/starting up/i);
  await expect(page.locator('#forge-health-live')).not.toContainText(
    /starting up/i,
  );
  await expect(page.locator('#earlier-data-notice')).toHaveCount(0);
  await expect(page.locator('.live-control .live-status')).toContainText(
    'Live',
  );
  await expect(page.locator('.live-control .live-status')).not.toContainText(
    'Starting up',
  );
  await expect(page.locator('#pr-rows .earlier-data')).toHaveCount(0);
}

test.describe('a restart with fresh saved rows', () => {
  test('rows a minute old leave the board looking normal', async ({ page }) => {
    await open(page, { forges: [saved(1)], prs: [heldRow(1), heldRow(2)] });
    await expectNoStartingUp(page);
    await expectAxeClean(page);
  });

  test('rows past the threshold keep the starting up wording', async ({
    page,
  }) => {
    await open(page, { forges: [saved(10)], prs: [heldRow(1)] });
    await expect(page.locator('#forge-health')).toContainText(
      'Starting up, showing data from',
    );
    await expect(page.locator('#earlier-data-notice')).toContainText(
      'Forge Board is starting up',
    );
    await expect(page.locator('.live-control .live-status')).toContainText(
      'Starting up',
    );
    await expect(page.locator('#pr-rows .earlier-data')).toHaveCount(1);
    await expectAxeClean(page);
  });

  test('a forge that has missed passes keeps the unreachable state, however fresh its rows', async ({
    page,
  }) => {
    await open(page, { forges: [outage(1)], prs: [heldRow(1)] });
    await expect(page.locator('#forge-health-live')).toContainText(
      'GitHub unreachable',
    );
    await expect(page.locator('#pr-rows .earlier-data')).toHaveCount(1);
  });

  test('the first full read leaves nothing of the start behind', async ({
    page,
  }) => {
    const state: State = { forges: [saved(1)], prs: [heldRow(1)] };
    await open(page, state);
    await expectNoStartingUp(page);

    state.forges = [up()];
    state.prs = [pr(1)];
    await expect(page.locator('#forge-health-live')).toContainText(
      'GitHub reachable',
    );
    await expectNoStartingUp(page);
    await expect(page.locator('body')).not.toContainText(/starting up/i);
  });
});
