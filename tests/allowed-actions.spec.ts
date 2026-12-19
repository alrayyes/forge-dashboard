import { expect, type Locator, type Page, type Route } from '@playwright/test';
import {
  actionsFooter,
  openActionsDialog,
  openMoreActions,
} from './actions-dialog-helper';
import { dashboardBody } from './dashboard-body-helper';
import { forgeHealth } from './forge-health-helper';
import { test } from './server-fixture';

// #805: a row renders the actions the server lists, and holds no copy of the
// rules. Each case below states `allowedActions` itself, in a way that
// disagrees with what the page used to work out from the raw fields, so
// passing proves the row follows the server's answer.

type Allowed = {
  action: string;
  primary?: boolean;
  blocked?: { code: string; message: string; next?: string };
};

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
    behind: false,
    ...overrides,
  };
}

async function open(page: Page, pr: Record<string, unknown>) {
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
        dashboardBody({
          generatedAt: new Date().toISOString(),
          forges: [forgeHealth('github')],
          pullRequests: [pr],
          issues: [],
          repos: [],
          hiddenDrafts: 0,
        }),
      ),
    }),
  );
  // Dependabot and Renovate pull requests are on the Bots page (#1192).
  await page.goto(
    /^(dependabot|renovate)/.test(String(pr.author))
      ? '/bots.html'
      : '/pull-requests.html',
  );
  await expect(page.locator('#pr-rows .row')).toHaveCount(1);
  return page.locator('#pr-rows .row').first();
}

const withActions = (actions: Allowed[]) => makePR({ allowedActions: actions });
// The row's dialog footer, opened.
const footerOf = async (row: Locator) =>
  actionsFooter(await openActionsDialog(row));
// The row draws one control (#943 step 3): the action the server marks
// primary, or, with none primary and Merge locked, the greyed Merge with its
// reason, or a Renovate rebase that is already waiting, or nothing. Everything
// else is in the pop-up's footer.
const ROW_ACTION =
  /^(Merge|Update branch|Close pull request|Auto-merge|Enable auto-merge|Cancel auto-merge|Dependabot: |Renovate: |Cancel Renovate rebase)/;
const rowActions = async (row: Locator) =>
  (
    await row
      .getByRole('button', { name: ROW_ACTION })
      .or(row.getByRole('switch', { name: ROW_ACTION }))
      .allInnerTexts()
  ).map((t) => t.trim());

test.describe('the row draws one action (#943)', () => {
  const blockedMerge = {
    action: 'merge',
    blocked: { code: 'checks_pending', message: 'Waiting for CI to finish' },
  };

  test('the primary action is the only one drawn, however many are offered', async ({
    page,
  }) => {
    const row = await open(
      page,
      withActions([
        { action: 'merge', primary: true },
        { action: 'auto_merge' },
        { action: 'close' },
      ]),
    );
    expect(await rowActions(row)).toEqual(['Merge']);
  });

  test('with no primary and Merge locked for a reason a person can act on, the row shows the locked Merge and its reason', async ({
    page,
  }) => {
    const row = await open(
      page,
      withActions([
        {
          action: 'merge',
          blocked: {
            code: 'blocked_by_protection',
            message: 'A required review is missing',
          },
        },
        { action: 'auto_merge' },
        { action: 'close' },
      ]),
    );
    expect(await rowActions(row)).toEqual(['Merge']);
    await expect(
      row.getByRole('button', { name: 'Merge', exact: true }),
    ).toHaveAttribute('aria-disabled', 'true');
    await expect(row).toContainText('A required review is missing');
  });

  test('with no primary and Merge only waiting on CI, the row shows the Auto-merge switch, not a locked Merge (#4663)', async ({
    page,
  }) => {
    const row = await open(
      page,
      withActions([
        blockedMerge,
        { action: 'auto_merge' },
        { action: 'close' },
      ]),
    );
    expect(await rowActions(row)).toEqual(['Auto-merge']);
    // The CI pill says it; no chip repeats it (#5886).
    await expect(row.locator('.wait-chip')).toHaveCount(0);
    await expect(row).not.toContainText('Waiting for CI');
  });
});

test.describe('the row follows allowedActions (#805)', () => {
  test("a blocked Merge shows the server's own reason and what unlocks it", async ({
    page,
  }) => {
    // Raw fields say a clean, passing, mergeable pull request.
    const row = await open(
      page,
      withActions([
        {
          action: 'merge',
          blocked: {
            code: 'blocked_by_protection',
            message: 'Server says no',
            next: 'Server says wait',
          },
        },
        { action: 'close' },
      ]),
    );

    await expect(row).toContainText('Server says no');
    await expect(row).toContainText('Server says wait');
    await expect(
      row.getByRole('button', { name: 'Merge', exact: true }),
    ).toHaveAttribute('aria-disabled', 'true');
  });

  test("Update branch listed as blocked is locked with the server's reason", async ({
    page,
  }) => {
    const row = await open(
      page,
      makePR({
        behind: true,
        allowedActions: [
          { action: 'merge' },
          {
            action: 'update_branch',
            blocked: { code: 'conflict', message: 'Server conflict words' },
          },
          { action: 'close' },
        ],
      }),
    );
    // A blocked Update branch stays beside the Behind chip, locked, with the
    // server's reason behind its info button (#7280); the footer has none.
    const update = row
      .locator('.behind-widget')
      .getByRole('button', { name: 'Update branch', exact: true });
    await expect(update).toHaveAttribute('aria-disabled', 'true');
    await expect(update).toHaveAccessibleDescription('Server conflict words');
    const info = row.getByRole('button', {
      name: 'Why Update branch is locked',
      exact: true,
    });
    await info.click();
    await expect(
      row.getByRole('status').filter({ hasText: 'Server conflict words' }),
    ).toBeVisible();
    const footer = await footerOf(row);
    await expect(
      footer.getByRole('button', { name: 'Update branch' }),
    ).toHaveCount(0);
    await expect(row.locator('.behind-widget')).toBeVisible();
  });

  test('a Dependabot-authored pull request with none listed has no Dependabot actions', async ({
    page,
  }) => {
    const row = await open(
      page,
      makePR({
        author: 'dependabot',
        allowedActions: [{ action: 'merge' }, { action: 'close' }],
      }),
    );
    await expect(row.getByRole('button', { name: /^Dependabot:/ })).toHaveCount(
      0,
    );
    await expect(
      (await footerOf(row)).getByRole('button', { name: /^Dependabot:/ }),
    ).toHaveCount(0);
  });

  test('Renovate rebase shows when listed, whoever authored the pull request', async ({
    page,
  }) => {
    // The row follows the server's list, not a guess from the author's name.
    const listed = await open(
      page,
      makePR({
        author: 'a-person',
        allowedActions: [
          { action: 'merge' },
          { action: 'bot_rebase' },
          { action: 'close' },
        ],
      }),
    );
    await footerOf(listed);
    await openMoreActions(page);
    await expect(
      page.getByRole('menuitem', { name: 'Renovate: Rebase' }),
    ).toBeVisible();
  });
});
