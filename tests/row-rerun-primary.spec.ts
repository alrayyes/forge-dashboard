import { expect, type Page, type Route } from '@playwright/test';
import { fullDashboard } from './server-fields-helper';
import { test } from './server-fixture';

// #5886: on a pull request with failing CI the server marks Rerun failed
// primary. The row has no Rerun button (the pop-up and the pipeline dialog
// have it), so it must draw what it drew with no primary: the Renovate
// Cancel rebase or a locked Dependabot Rebase. A failing row never draws
// Merge, locked or not.
//
// No lower layer catches this. rowPrimaryAction has a unit test, but the bug
// was the wiring: the row's action cell (features/rows/row-action-cell.ts)
// reading the raw primary and falling to its default. Only a rendered row shows which control it
// drew, and the generated allowed-actions fixture has no row that combines
// Cancel rebase with a Rerun primary, so each case states its own actions.

type Allowed = {
  action: string;
  primary?: boolean;
  blocked?: { code: string; message: string; next?: string };
};

const checksFailing = {
  code: 'checks_failing',
  message: 'CI is failing',
};

// The helper types a row by the few fields it reads; the rest is the mock's.
const pr = (row: Record<string, unknown>) => row as { ci: string };

async function open(page: Page, author: string, actions: Allowed[]) {
  await page.route('**/api/v1/dashboard/stream*', (route: Route) =>
    route.abort(),
  );
  await page.route('**/api/v1/settings/bot-pr-updates', (route: Route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ allowBotPrUpdates: false }),
    }),
  );
  await page.route('**/api/v1/dashboard*', (route: Route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify(
        fullDashboard([
          pr({
            forge: 'github',
            repo: 'alrayyes/forge-dashboard',
            number: 42,
            title: 'A pull request',
            url: 'https://example.com/42',
            author,
            draft: false,
            ci: 'failure',
            labels: [],
            createdAt: new Date().toISOString(),
            updatedAt: new Date().toISOString(),
            mergeStatus: 'mergeable',
            behind: false,
            kind: /^(dependabot|renovate)/.test(author)
              ? 'dependency'
              : 'regular',
            allowedActions: actions,
          }),
        ]),
      ),
    }),
  );
  await page.goto(
    /^(dependabot|renovate)/.test(author)
      ? '/bots.html'
      : '/pull-requests.html',
  );
  await expect(page.locator('#pr-rows .row')).toHaveCount(1);
  return page.locator('#pr-rows .row').first();
}

const rerun = { action: 'rerun_checks', primary: true };
const mergeLocked = { action: 'merge', blocked: checksFailing };
// A reason a person can act on, which is what keeps a locked Merge on the row.
const mergeNeedsReview = {
  action: 'merge',
  blocked: {
    code: 'blocked_by_protection',
    message: 'A required review is missing',
  },
};
// Every control a row can draw beside its status.
const ROW_ACTION =
  /^(Merge|Update branch|Close pull request|Auto-merge|Enable auto-merge|Cancel auto-merge|Dependabot: |Renovate: |Cancel Renovate rebase|Rerun)/;

test.describe('a failing row whose primary is Rerun failed (#5886)', () => {
  test('a Renovate row with a rebase waiting still draws Cancel rebase, and no Rerun', async ({
    page,
  }) => {
    const row = await open(page, 'renovate[bot]', [
      mergeLocked,
      { action: 'close' },
      { action: 'cancel_bot_rebase' },
      rerun,
    ]);
    await expect(
      row.getByRole('button', { name: 'Cancel Renovate rebase' }),
    ).toBeVisible();
    await expect(row.getByRole('button', { name: /^Rerun/ })).toHaveCount(0);
  });

  test('a Dependabot row with its Rebase locked still draws the locked Rebase, and no Rerun', async ({
    page,
  }) => {
    const row = await open(page, 'dependabot[bot]', [
      mergeLocked,
      { action: 'close' },
      {
        action: 'bot_rebase',
        blocked: {
          code: 'awaiting_approval',
          message: 'Runs are held for approval',
        },
      },
      { action: 'bot_recreate' },
      rerun,
    ]);
    await expect(
      row.getByRole('button', { name: 'Dependabot: Rebase', exact: true }),
    ).toBeVisible();
    await expect(row.getByRole('button', { name: /^Rerun/ })).toHaveCount(0);
  });

  test('a row with Merge locked draws neither Merge nor Rerun', async ({
    page,
  }) => {
    // Failing CI never draws Merge on the row (#4953), so this is the one
    // case where nothing is the right answer.
    const row = await open(page, 'a-person', [
      mergeNeedsReview,
      { action: 'close' },
      rerun,
    ]);
    await expect(row.getByRole('button', { name: ROW_ACTION })).toHaveCount(0);
  });

  test('a row with only Rerun failed draws no action', async ({ page }) => {
    const row = await open(page, 'a-person', [rerun]);
    await expect(row.getByRole('button', { name: ROW_ACTION })).toHaveCount(0);
  });
});
