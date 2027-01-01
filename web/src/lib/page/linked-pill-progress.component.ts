import {
  allowedActionsFixture,
  outputFor,
  type StandInPR,
} from '../../../../tests/allowed-actions-stand-in';
import {
  pushChecks as pushFeed,
  serveChecks as serveFeed,
} from '../../../../tests/checks-feed-helper';
import { dashboardBody } from '../../../../tests/dashboard-body-helper';
import {
  issueDetailsBody,
  pullRequestDetailsBody,
} from '../../../../tests/details-body-helper';
import { fullIssue, fullPullRequest } from '../../../../tests/full-rows-helper';
import generated from '../../../../tests/generated/forge-capabilities.json';
import { fullDashboard } from '../pull-dashboard-fixture';
import {
  AxeBuilder,
  expect,
  onHarness,
  type Page,
  type Route,
  test,
} from './pipeline-run-output-harness';

// Moved whole from tests/linked-pill-progress.spec.ts (#5931): the real page is mounted over
// a stand-in server.

const table = generated as { forges: Record<string, object> };
const health = (forge: 'github' | 'forgejo') => ({
  forge,
  reachable: true,
  repoCount: 1,
  capabilities: { ...table.forges[forge] },
});

// What the server adds to a row, as the e2e fixtures' stand-in did on the
// spec's mocked snapshot. What the row states wins.
const answered = <T extends object>(row: T) => {
  const answer = outputFor(allowedActionsFixture, row as unknown as StandInPR);
  return fullPullRequest({
    allowedActions: answer.allowedActions,
    status: answer.status,
    kind: answer.kind,
    ...(row as T & { ci: string }),
    outOfDate: answer.outOfDate,
  });
};

// The stream never connects, as the spec's aborted request never did.
class DeadSource extends EventTarget {
  readyState = 2;
  onerror: ((e: Event) => void) | null = null;
  constructor() {
    super();
    queueMicrotask(() => {
      const failed = new Event('error');
      this.onerror?.(failed);
      this.dispatchEvent(failed);
    });
  }
  close() {}
}

// As tests/server-fixture.ts does (a reader who left the filters open), and
// with the app layout's `.wrap` around the page, which sets its width.
async function visit(page: Page, path: string) {
  window.EventSource = DeadSource as unknown as typeof EventSource;
  localStorage.setItem('forge-board-filters-open', 'yes');
  // As tests/fixtures.ts does: these tests read the Related section's pills.
  localStorage.setItem('related-band-open', 'true');
  document.documentElement.setAttribute('data-filters-open', '');
  await page.goto(path);
  document.querySelector('body > main')?.classList.add('wrap');
}

// The harness picks the page from the path alone, so the query the page reads
// is put on the address first.
async function visitQuery(page: Page, path: string, query: string) {
  history.replaceState(history.state, '', query);
  await visit(page, path);
}

const serveChecks = onHarness(serveFeed);
const pushChecks = onHarness(pushFeed);

// A linked pull request's pipeline on an issue row is a glyph in its state's
// colour with the state in hidden text, not the full pill with its count and
// fill. The dialog's Related band keeps the full pill. Mocks /api/v1/dashboard and the details
// endpoints only and writes no saved state.

const ago = (minutes: number) =>
  new Date(Date.now() - minutes * 60_000).toISOString();
const REPO = 'alrayyes/forge-dashboard';
const CHECKS = { passed: 12, running: 2, waiting: 30, failed: 0 };

const linked = (number: number, ci: string, checks?: object) => ({
  forge: 'github',
  repo: REPO,
  number,
  draft: false,
  pageUrl: `/pull-requests.html?pr=github/${REPO}/${number}`,
  ci,
  checks: {
    passed: 0,
    running: 0,
    waiting: 0,
    failed: 0,
    skipped: 0,
    unknown: 0,
    ...checks,
  },
  awaitingWorkflowApproval: false,
  checksIncomplete: false,
});

const issue = (number: number, linkedPullRequests: unknown[]) => ({
  forge: 'github',
  repo: REPO,
  number,
  title: `Issue ${number}`,
  url: `https://example.com/issues/${number}`,
  author: 'ryankes',
  labels: [],
  createdAt: ago(60),
  updatedAt: ago(5),
  linkedPullRequests,
});

const pullRequest = (number: number, ci: string, checks?: object) =>
  answered({
    forge: 'github',
    repo: REPO,
    number,
    title: `Pull request ${number}`,
    url: `https://example.com/pull/${number}`,
    author: 'ryankes',
    draft: false,
    ci,
    checks,
    labels: [],
    createdAt: ago(60),
    updatedAt: ago(5),
    mergeStatus: 'blocked',
    behind: false,
    kind: 'regular',
  });

const details = pullRequestDetailsBody({
  description: {
    text: 'Closes the issue.',
    format: 'markdown',
    truncated: false,
    edited: false,
    reactions: {
      thumbsUp: { count: 0, logins: [] },
      thumbsDown: { count: 0, logins: [] },
    },
  },
  comments: [],
  commentCount: 0,
  commentsTruncated: false,
  releaseNotes: null,
});

const issueDetails = issueDetailsBody({
  description: details.description,
  comments: [],
  commentCount: 0,
  commentsTruncated: false,
});

// The whole dashboard body around the rows.
const board = (
  prs: ReturnType<typeof pullRequest>[],
  issues: ReturnType<typeof issue>[],
) =>
  dashboardBody({
    ...fullDashboard([]),
    forges: [health('github')],
    pullRequests: prs,
    issues: issues.map((i) => fullIssue(i)),
  });

async function mockBoard(page: Page) {
  await page.route('**/api/v1/dashboard*', (route: Route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify(
        board(
          [
            pullRequest(12, 'pending', CHECKS),
            pullRequest(13, 'none'),
            pullRequest(14, 'success', { passed: 4 }),
            pullRequest(15, 'failure', { passed: 3, failed: 1 }),
          ],
          [
            issue(1, [linked(12, 'pending', CHECKS)]),
            issue(2, [linked(13, 'none')]),
            issue(3, [linked(14, 'success', { passed: 4 })]),
            issue(4, [linked(15, 'failure', { passed: 3, failed: 1 })]),
          ],
        ),
      ),
    }),
  );
  for (const [endpoint, body] of [
    ['pull-requests', details],
    ['issues', issueDetails],
  ] as const)
    await page.route(`**/api/v1/${endpoint}/details*`, (route: Route) =>
      route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify(body),
      }),
    );
}

const issuePill = (page: Page, number: number) =>
  page
    .locator('#issue-rows .row', { hasText: `Issue ${number}` })
    .locator('.linked-pr .ci-glyph');
for (const [width, scheme] of [390, 768, 1280].flatMap((w) =>
  (['light', 'dark'] as const).map((c) => [w, c] as const),
)) {
  test.describe(`at ${width}px, ${scheme}`, () => {
    test.beforeEach(async ({ page }) => {
      await page.setViewportSize({ width, height: 900 });
      await page.emulateMedia({ colorScheme: scheme });
    });

    test('the issue dialog draws the pill of its pull request the same', async ({
      page,
    }) => {
      await mockBoard(page);
      await visitQuery(page, '/issues.html', `?issue=github/${REPO}/1`);
      const dialog = page.getByRole('dialog', { name: /^Issue details/ });
      const pill = dialog.locator('.linked-pr .ci-pill').first();
      await expect(
        pill.locator('.ci-label:not(.ci-label-over) .ci-count'),
      ).toBeVisible();
      await expect(
        pill.locator('.ci-label:not(.ci-label-over) .ci-count'),
      ).toHaveAttribute('data-count', '12/44');
      await expect(pill.locator('.ci-fill')).toBeVisible();
      const results = await new AxeBuilder({ page })
        .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
        .analyze();
      expect(results.violations).toEqual([]);
    });

    test('the pull request dialog header shows the count and the fill', async ({
      page,
    }) => {
      await mockBoard(page);
      await visitQuery(page, '/pull-requests.html', `?pr=github/${REPO}/12`);
      const dialog = page.getByRole('dialog', {
        name: /^Pull request details/,
      });
      const pill = dialog.locator('.ci-pill').first();
      await expect(
        pill.locator('.ci-label:not(.ci-label-over) .ci-count'),
      ).toBeVisible();
      await expect(
        pill.locator('.ci-label:not(.ci-label-over) .ci-count'),
      ).toHaveText('12/44');
      await expect(pill.locator('.ci-fill')).toBeVisible();
      const results = await new AxeBuilder({ page })
        .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
        .analyze();
      expect(results.violations).toEqual([]);
    });

    test('a check fact that arrives changes the glyph on the row', async ({
      page,
    }) => {
      const subject = {
        kind: 'pull_request' as const,
        forge: 'github',
        fullName: REPO,
        number: 12,
      };
      const job = (name: string, status: string, conclusion?: string) => ({
        name,
        status,
        ...(conclusion ? { conclusion } : {}),
        url: `https://example.com/r/${name}`,
      });
      const checks = await serveChecks(page, () => [
        job('a', 'completed', 'success'),
        job('b', 'in_progress'),
        job('c', 'in_progress'),
        job('d', 'queued'),
      ]);
      await mockBoard(page);
      await visit(page, '/issues.html');
      const word = issuePill(page, 1).locator('.sr-only');
      await expect(word).toHaveText('Running');
      // The snapshot says Running before the page has watched the pull
      // request. A list pushed before the first listing has landed is dropped,
      // or overwritten by that listing.
      await expect.poll(() => checks.asked.map((s) => s.number)).toContain(12);
      await checks.idle();

      await pushChecks(page, subject, [
        job('a', 'completed', 'success'),
        job('b', 'completed', 'success'),
        job('c', 'completed', 'success'),
        job('d', 'completed', 'success'),
      ]);
      await expect(word).toHaveText('Passed');
    });

    test('the row stays inside the screen and axe is clean', async ({
      page,
    }) => {
      await mockBoard(page);
      await visit(page, '/issues.html');
      await expect(issuePill(page, 1)).toBeVisible();
      const over = await page.evaluate(
        () => document.documentElement.scrollWidth > window.innerWidth,
      );
      expect(over).toBe(false);
      const results = await new AxeBuilder({ page })
        .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
        .analyze();
      expect(results.violations).toEqual([]);
    });
  });
}
