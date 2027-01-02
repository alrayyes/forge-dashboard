import {
  allowedActionsFixture,
  outputFor,
  type StandInPR,
} from '../../../../tests/allowed-actions-stand-in';
import { dashboardBody } from '../../../../tests/dashboard-body-helper';
import { fullPullRequest } from '../../../../tests/full-rows-helper';
import generated from '../../../../tests/generated/forge-capabilities.json';
import { fullDashboard } from '../data/pull-dashboard-fixture';
import {
  expect,
  type Page,
  type Route,
  test,
} from './pipeline-run-output-harness';

// Moved whole from tests/rate-limit-actions.spec.ts (#5931): the real page is mounted over
// a stand-in server.

const table = generated as { forges: Record<string, object> };
const forgeHealth = (
  forge: 'github' | 'forgejo',
  over: Record<string, unknown> = {},
) => ({
  forge,
  reachable: true,
  repoCount: 1,
  capabilities: { ...table.forges[forge] },
  ...over,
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

// As tests/server-fixture.ts does (a reader who left the filters open).
async function visit(page: Page, path: string) {
  window.EventSource = DeadSource as unknown as typeof EventSource;
  localStorage.setItem('forge-board-filters-open', 'yes');
  document.documentElement.setAttribute('data-filters-open', '');
  await page.goto(path);
}

// A rate limit is a "wait until" condition, not a transient fault: the
// forge says when it resets, so the blocked actions are greyed out with
// that time, carry no Retry button, and come back by themselves.
// https://github.com/alrayyes/forge-dashboard/issues/732

interface RateLimit {
  limit: number;
  remaining: number;
  resetsAt: string;
}

function makePR(overrides: Record<string, unknown> = {}) {
  return {
    forge: 'github',
    repo: 'alrayyes/forge-dashboard',
    number: 42,
    title: 'A pull request',
    url: 'https://example.com/42',
    author: 'claude',
    draft: false,
    ci: 'success',
    labels: [],
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
    mergeStatus: 'mergeable',
    behind: true,
    ...overrides,
  };
}

async function mockDashboard(
  page: Page,
  restBudget?: RateLimit,
  prs: Record<string, unknown>[] = [makePR()],
) {
  const body = () =>
    JSON.stringify(
      dashboardBody({
        ...fullDashboard([]),
        generatedAt: new Date().toISOString(),
        forges: [
          forgeHealth('github', {
            ...(restBudget && {
              rateLimits: [{ name: 'rest', helpUrl: HELP_URL, ...restBudget }],
            }),
          }),
        ],
        pullRequests: prs.map(answered),
        issues: [],
      }),
    );
  await page.route('**/api/v1/dashboard*', (route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: body(),
    }),
  );
}

const HELP_URL =
  'https://docs.github.com/en/rest/using-the-rest-api/rate-limits-for-the-rest-api';

// tests/forge-health-helper.ts, which imports Playwright.
async function openForgeStatus(page: Page) {
  await page.locator('.live-status-button').click();
  const dialog = page.getByRole('dialog', { name: 'Forge status' });
  await expect(dialog).toBeVisible();
  return dialog;
}

const exhausted = (inMs = 12 * 60 * 1000): RateLimit => ({
  limit: 5000,
  remaining: 0,
  resetsAt: new Date(Date.now() + inMs).toISOString(),
});

test.describe('rate-limited actions (#732)', () => {
  test('grouped by repo, the reset time is stated once in the banner, not under each group', async ({
    page,
  }) => {
    await mockDashboard(page, exhausted(), [
      makePR({ number: 1 }),
      makePR({ number: 2, repo: 'alrayyes/other' }),
    ]);
    await visit(page, '/pull-requests.html');
    await page.locator('#shared-group-select').selectOption('repo');
    await expect(page.locator('#pr-rows .row')).toHaveCount(2);

    await expect(page.locator('#pr-rows .group-rate-limit')).toHaveCount(0);
    // One status for the forge, not one per group.
    await expect(
      (await openForgeStatus(page)).getByRole('heading', { level: 3 }),
    ).toHaveCount(1);
  });
});
