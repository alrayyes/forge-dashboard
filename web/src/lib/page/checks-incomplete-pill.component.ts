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
  AxeBuilder,
  expect,
  type Page,
  type Route,
  test,
} from './pipeline-run-output-harness';

// Moved whole from tests/checks-incomplete-pill.spec.ts (#5931): the real page is mounted over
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
    behind: false,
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

// While the server says a pull request's check list is incomplete
// (`checksIncomplete`), the total is not final, so its pill keeps its state
// word, draws no count and no fill, and says the list is not complete in its
// accessible name, on a phone too. The server sends the fact; the page words it.
// https://github.com/alrayyes/forge-dashboard/issues/4253

function pr(number: number, title: string, checksIncomplete: boolean) {
  return {
    forge: 'forgejo',
    repo: 'alrayyes/app',
    number,
    title,
    url: `https://git.example/alrayyes/app/pulls/${number}`,
    author: 'claude',
    draft: false,
    ci: 'pending',
    checks: { passed: 1, running: 1, waiting: 2, failed: 0 },
    checksIncomplete,
    labels: [],
    createdAt: new Date().toISOString(),
    updatedAt: new Date(Date.now() - (200 - number) * 1000).toISOString(),
    mergeStatus: 'mergeable',
  };
}

async function openBoard(page: Page) {
  await page.route('**/api/v1/dashboard*', (route: Route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify(
        dashboardBody({
          ...fullDashboard([]),
          generatedAt: new Date().toISOString(),
          forges: [forgeHealth('forgejo')],
          pullRequests: [
            answered(pr(1, 'Still counting', true)),
            answered(pr(2, 'All listed', false)),
          ],
          issues: [],
          openIssueCount: 0,
          repos: [],
          hiddenDrafts: 0,
        }),
      ),
    }),
  );
  await visit(page, '/pull-requests.html');
  await expect(page.locator('#pr-rows > .row').first()).toBeVisible();
}

const pill = (page: Page, title: string) =>
  page.locator('#pr-rows > .row', { hasText: title }).locator('.ci-pill');

for (const [name, size] of [
  ['desktop', { width: 1280, height: 800 }],
  ['phone', { width: 390, height: 800 }],
] as const) {
  test.describe(`an incomplete check list on a ${name}`, () => {
    test.beforeEach(async ({ page }) => {
      await page.setViewportSize(size);
    });

    test('the word stays, no count is drawn and the name says why', async ({
      page,
    }) => {
      await openBoard(page);

      const counting = pill(page, 'Still counting');
      await expect(
        counting.locator('.ci-label:not(.ci-label-over) .ci-word'),
      ).toHaveText('Running');
      await expect(
        counting.locator('.ci-label:not(.ci-label-over) .ci-count'),
      ).toHaveText('');
      await expect(counting).not.toHaveClass(/filled/);
      await expect(counting).toHaveAccessibleName(
        /^Running .*not complete yet\.$/,
      );
    });

    test('a complete list draws its count and fill', async ({ page }) => {
      await openBoard(page);

      await expect(
        pill(page, 'All listed').locator(
          '.ci-label:not(.ci-label-over) .ci-count',
        ),
      ).toHaveText('1/4');
      await expect(pill(page, 'All listed')).toHaveClass(/filled/);
    });

    test('has no axe violations', async ({ page }) => {
      await openBoard(page);

      const results = await new AxeBuilder({ page })
        .include('#pr-rows')
        .analyze();

      expect(results.violations).toEqual([]);
    });
  });
}
