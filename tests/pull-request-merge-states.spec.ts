import AxeBuilder from '@axe-core/playwright';
import { expect, type Page } from '@playwright/test';
import {
  actionsFooter,
  closeActionsDialog,
  openActionsDialog,
} from './actions-dialog-helper';
import { dashboardBody } from './dashboard-body-helper';
import { forgeHealth } from './forge-health-helper';
import { test } from './server-fixture';

// #705: Merge is always on an open pull request's row. Clickable when the
// forge says it can go, locked with a visible reason when it can't, and
// Close sits in the row's dialog in every one of these states.

interface MockPR {
  forge: string;
  repo: string;
  number: number;
  title: string;
  url: string;
  author: string;
  draft: boolean;
  ci: string;
  labels: string[];
  createdAt: string;
  updatedAt: string;
  mergeStatus: string;
  [key: string]: unknown;
}

function makePR(overrides?: Partial<MockPR>): MockPR {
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
    ...overrides,
  };
}

function mockDashboard(page: Page, pr: MockPR) {
  return page.route('**/api/v1/dashboard*', (route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify(
        dashboardBody({
          generatedAt: new Date().toISOString(),
          forges: [forgeHealth('github')],
          pullRequests: [pr],
          issues: [],
        }),
      ),
    }),
  );
}

// For a test whose first assertions are all absences: those pass at once, so
// the test could end before the dashboard response is fulfilled and its mock
// checked against the spec (#7053). Registered before goto, so it can't miss.
async function gotoAndAwaitDashboard(page: Page, url: string) {
  const dashboard = page.waitForResponse(
    (res) => new URL(res.url()).pathname === '/api/v1/dashboard',
  );
  await page.goto(url);
  await dashboard;
}

const rowOf = (page: Page) => page.locator('#pr-rows .row').first();

test.describe('Merge states on a pull request row', () => {
  test.beforeEach(async ({ page }) => {
    // The live stream isn't part of these tests. Aborted, so no real stream
    // stays open against the server.
    await page.route('**/api/v1/dashboard/stream*', (route) => route.abort());
    // Each test installs its dashboard mock, then loads the page once.
  });

  // #4528, #5886: a row that only waits on CI has no locked Merge, no status
  // block and no chip, armed or not. The CI pill says it.
  test('waiting on CI draws no wait words or locked Merge, armed or not', async ({
    page,
  }) => {
    await mockDashboard(
      page,
      makePR({
        ci: 'pending',
        autoMergeEnabled: true,
        autoMerge: {
          state: 'waiting',
          code: 'checks_pending',
          message: 'Waiting for checks.',
        },
      }),
    );
    await gotoAndAwaitDashboard(page, '/pull-requests.html');

    const row = rowOf(page);
    await expect(row.locator('.wait-chip')).toHaveCount(0);
    await expect(row.getByText('Waiting for CI')).toHaveCount(0);
    await expect(
      row.getByRole('button', { name: 'Merge', exact: true }),
    ).toHaveCount(0);
  });

  // One journey for a blocked Merge. Which states block it, and the words for
  // each, are the server's and are pinned in Go (TestAllowedActions and
  // TestAllowedActions_BlockedMergeReasonPerState): the page prints the
  // reason it is given. What only a browser proves is below.
  test('a blocked Merge is locked with the visible reason, described to assistive tech, focusable and inert', async ({
    page,
  }) => {
    await mockDashboard(
      page,
      makePR({ mergeStatus: 'blocked', ci: 'success' }),
    );
    let mergeCalled = false;
    await page.route('**/api/v1/pull-requests/merge', (route) => {
      mergeCalled = true;
      return route.fulfill({ status: 204 });
    });
    await page.goto('/pull-requests.html');

    const row = rowOf(page);
    const merge = row.getByRole('button', { name: 'Merge', exact: true });
    await expect(merge).toHaveAttribute('aria-disabled', 'true');
    await expect(row.getByText('Blocked by the forge').first()).toBeVisible();
    await expect(merge).toHaveAccessibleDescription(/Blocked by the forge/);
    await expect(row.getByRole('button', { name: 'Retry' })).toHaveCount(0);

    await merge.focus();
    await expect(merge).toBeFocused();

    // force: Playwright otherwise waits forever for an aria-disabled button
    // to become enabled, and the click landing on it is the whole point.
    await merge.click({ force: true });
    await expect(
      row.getByRole('button', { name: 'Confirm merge?' }),
    ).toHaveCount(0);
    expect(mergeCalled).toBe(false);

    // Close stays off the row while Merge is locked; it is in the dialog.
    await expect(
      row.getByRole('button', { name: 'Close pull request', exact: true }),
    ).toHaveCount(0);
    const dialog = await openActionsDialog(row);
    await expect(
      actionsFooter(dialog).getByRole('button', {
        name: 'Close pull request',
        exact: true,
      }),
    ).toBeVisible();
  });

  // The page prints the reason it is given, whatever the state. These render
  // the two other locked states once each, with CI not pending.
  for (const [mergeStatus, reason] of [['blocked', /blocked/i]] as const) {
    test(`a ${mergeStatus} pull request shows a locked Merge with the reason in its description`, async ({
      page,
    }) => {
      await mockDashboard(page, makePR({ mergeStatus, ci: 'success' }));
      await page.goto('/pull-requests.html');

      const merge = rowOf(page).getByRole('button', {
        name: 'Merge',
        exact: true,
      });
      await expect(merge).toHaveAttribute('aria-disabled', 'true');
      await expect(merge).toHaveAccessibleDescription(reason);
    });
  }

  // A confirmed conflict shows its warning alone on the row (#3770); the
  // locked Merge and its reason are in the pop-up's footer.
  test('a conflicting pull request shows the warning, no Merge on the row, and a locked Merge with the reason in the dialog', async ({
    page,
  }) => {
    await mockDashboard(
      page,
      makePR({ mergeStatus: 'conflicting', ci: 'success' }),
    );
    await page.goto('/pull-requests.html');

    const row = rowOf(page);
    // #7032: the warning is the Conflict chip on the row. Waiting for it also
    // waits for the first paint; a count of 0 on an unpainted row passed or
    // failed by timing (#7054).
    await expect(row.locator('.merge-pill.conflicting')).toHaveText('Conflict');
    await expect(
      row.getByRole('button', { name: 'Merge', exact: true }),
    ).toHaveCount(0);
    const dialog = await openActionsDialog(row);
    const merge = actionsFooter(dialog).getByRole('button', {
      name: 'Merge',
      exact: true,
    });
    await expect(merge).toHaveAttribute('aria-disabled', 'true');
    await expect(merge).toHaveAccessibleDescription(/merge conflict/i);
  });

  test('ready: Merge is clickable with no reason shown, and Close is in the dialog beside the Hide items', async ({
    page,
  }) => {
    await mockDashboard(page, makePR());
    await page.goto('/pull-requests.html');

    const row = rowOf(page);
    const merge = row.getByRole('button', { name: 'Merge', exact: true });
    await expect(merge).toBeEnabled();
    await expect(merge).not.toHaveAttribute('aria-disabled', 'true');
    await expect(row.locator('.row-action-note')).toHaveCount(0);

    // Close shares the dialog footer with the Hide items (#841).
    const dialog = await openActionsDialog(row);
    await expect(
      actionsFooter(dialog).getByRole('button', {
        name: 'Close pull request',
        exact: true,
      }),
    ).toBeVisible();
    await closeActionsDialog(dialog);

    await merge.click();
    await expect(
      row.getByRole('button', { name: 'Confirm merge?' }),
    ).toBeVisible();
  });

  test('a Renovate pull request waiting on CI keeps its bot layout, with no wait words and Close in the dialog', async ({
    page,
  }) => {
    await mockDashboard(
      page,
      makePR({
        author: 'renovate[bot]',
        title: 'chore(deps): update dependency foo to v2',
        ci: 'pending',
      }),
    );
    // Bot pull requests are on the Bots page, not the main list (#1192).
    await gotoAndAwaitDashboard(page, '/bots.html');

    const row = rowOf(page);
    // Only waiting on CI, so the pill says it: no chip and no locked Merge
    // (#4528, #5886).
    await expect(row.getByText('Waiting for CI')).toHaveCount(0);
    await expect(
      row.getByRole('button', { name: 'Merge', exact: true }),
    ).toHaveCount(0);
    const dialog = await openActionsDialog(row);
    await expect(
      actionsFooter(dialog).getByRole('button', {
        name: 'Close pull request',
        exact: true,
      }),
    ).toBeVisible();
  });

  for (const [name, overrides] of [
    ['blocked', { mergeStatus: 'blocked', ci: 'success' }],
    ['ready', {}],
  ] as const) {
    test(`${name}: no axe-core violations`, async ({ page }) => {
      await mockDashboard(page, makePR(overrides));
      await page.goto('/pull-requests.html');
      await expect(
        rowOf(page).getByRole('button', { name: 'Merge', exact: true }),
      ).toBeVisible();

      const results = await new AxeBuilder({ page })
        .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
        .analyze();
      expect(results.violations).toEqual([]);
    });
  }

  test('axe-core finds nothing with the dialog open on a waiting row', async ({
    page,
  }) => {
    await mockDashboard(page, makePR({ ci: 'pending' }));
    await page.goto('/pull-requests.html');
    await openActionsDialog(rowOf(page));

    const results = await new AxeBuilder({ page })
      .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
      .analyze();
    expect(results.violations).toEqual([]);
  });
});
