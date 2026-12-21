import AxeBuilder from '@axe-core/playwright';
import { expect, type Locator, type Page, type Route } from '@playwright/test';
import { actionError } from './action-error-helper';
import {
  actionsFooter,
  autoMergeSwitch,
  chooseFromMenu,
  closeFromPill,
  closeMenuItem,
  openActionsDialog,
  openMoreActions,
  viaActionsDialog,
} from './actions-dialog-helper';
import { dashboardBody } from './dashboard-body-helper';
import { forgeHealth } from './forge-health-helper';
import { test } from './server-fixture';

// Close, Update branch, Enable auto-merge, and the Dependabot and Renovate
// rebases answer a refused request the way Merge does (#751): a structured
// ActionError with a `code` and a `message`. These tests mock that response
// and check each action's row and toast render it. Which code a forge
// refusal earns is tested in Go (internal/api, internal/dashboard).

const REPO = 'alrayyes/forge-dashboard';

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
  behind: boolean;
  autoMergeEnabled: boolean;
}

function makePR(overrides: Partial<MockPR> = {}): MockPR {
  return {
    forge: 'github',
    repo: REPO,
    number: 42,
    title: 'A pull request',
    url: 'https://example.com/42',
    author: 'claude',
    draft: false,
    ci: 'pending',
    labels: [],
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
    mergeStatus: 'blocked',
    behind: false,
    autoMergeEnabled: false,
    ...overrides,
  };
}

function snapshot(prs: MockPR[]) {
  return JSON.stringify(
    dashboardBody({
      generatedAt: new Date().toISOString(),
      forges: [forgeHealth('github')],
      pullRequests: prs,
      issues: [],
    }),
  );
}

async function mockBoard(page: Page, prs: MockPR[]) {
  await page.route('**/api/v1/dashboard*', (route: Route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: snapshot(prs),
    }),
  );
  await page.route('**/api/v1/dashboard/refresh', (route: Route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: snapshot(prs),
    }),
  );
  await page.route('**/api/v1/settings/bot-pr-updates', (route: Route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ allowBotPrUpdates: false }),
    }),
  );
}

// The action is locked and says why. A button is aria-disabled and described
// by the reason; the dialog's locked Close is a note at the top of its body.
async function expectLocked(
  d: Driver,
  row: Locator,
  reasons: (string | RegExp)[],
): Promise<void> {
  if (d.lockNote) {
    await footerOf(row);
    const note = row
      .page()
      .getByRole('dialog', { name: /^Pull request details/ })
      .locator('.details-lock-note');
    await expect(note).toContainText(`${d.button} is locked`);
    for (const reason of reasons) await expect(note).toContainText(reason);
    return;
  }
  const button = await d.find(row);
  await expect(button).toHaveAttribute('aria-disabled', 'true');
  for (const reason of reasons)
    await expect(button).toHaveAccessibleDescription(reason);
}

// The row's dialog footer, opened unless it already is. A spec that looks at
// an action after a refusal reaches it here; the dialog stays open for the
// assertions that follow.
async function footerOf(row: Locator): Promise<Locator> {
  const open = row
    .page()
    .getByRole('dialog', { name: /^Pull request details/ });
  if (await open.isVisible()) return actionsFooter(open);
  return actionsFooter(await openActionsDialog(row));
}

type Driver = {
  name: string;
  endpoint: string;
  pr: Partial<MockPR>;
  // The accessible name of the action's button.
  button: string;
  // Clicks through to the request, confirm step included.
  act: (row: Locator) => Promise<void>;
  // Finds the action's button again, after a refusal.
  find: (row: Locator) => Promise<Locator>;
  // The locked action is a note in the dialog, not a disabled button.
  lockNote?: boolean;
  // Where an action's lock leaves a Retry that re-checks the row instead of
  // a disabled button (Update branch).
  retryOnLock?: boolean;
  // A code only this action has, with the message the server sends.
  specific?: { code: string; message: string; locks: boolean };
};

const drivers: Driver[] = [
  {
    name: 'Close',
    endpoint: '**/api/v1/pull-requests/close',
    pr: {},
    button: 'Close pull request',
    act: (row) =>
      viaActionsDialog(row, async (_footer, dialog) => {
        await closeFromPill(dialog);
      }),
    // A Close that may be pressed is in the pill's menu.
    find: async (row) => {
      await footerOf(row);
      return closeMenuItem(row.page().getByRole('dialog'));
    },
    // A locked one has no menu: its reason is a note at the top of the body.
    lockNote: true,
  },
  {
    name: 'Update branch',
    endpoint: '**/api/v1/pull-requests/update-branch',
    pr: { behind: true, ci: 'success', mergeStatus: 'mergeable' },
    button: 'Update branch',
    // Beside the Behind chip on the row (#7280), no longer in the pop-up.
    act: (row) => row.getByRole('button', { name: 'Update branch' }).click(),
    find: async (row) =>
      row.getByRole('button', { name: 'Update branch', exact: true }),
    retryOnLock: true,
    specific: actionError({
      code: 'conflict',
      message: "Can't update cleanly. Resolve the conflict on the forge.",
      locks: true,
    }),
  },
  {
    name: 'Enable auto-merge',
    endpoint: '**/api/v1/pull-requests/auto-merge',
    pr: {},
    button: 'Enable auto-merge',
    act: (row) =>
      viaActionsDialog(row, () => autoMergeSwitch(row.page()).click()),
    find: async (row) => {
      await footerOf(row);
      return autoMergeSwitch(row.page());
    },
    specific: actionError({
      code: 'auto_merge_not_allowed',
      message:
        "Auto-merge isn't allowed for this pull request. Turn it on in the repo's settings.",
      locks: true,
    }),
  },
  {
    name: 'Dependabot: Rebase',
    endpoint: '**/api/v1/pull-requests/bot-rebase',
    pr: { author: 'dependabot' },
    button: 'Dependabot: Rebase',
    act: (row) =>
      viaActionsDialog(row, (footer) =>
        footer.getByRole('button', { name: 'Dependabot: Rebase' }).click(),
      ),
    find: async (row) =>
      (await footerOf(row)).getByRole('button', { name: 'Dependabot: Rebase' }),
  },
  {
    name: 'Renovate: Rebase',
    endpoint: '**/api/v1/pull-requests/bot-rebase',
    pr: { author: 'renovate[bot]' },
    button: 'Renovate: Rebase',
    act: (row) =>
      viaActionsDialog(row, () =>
        chooseFromMenu(row.page(), 'Renovate: Rebase'),
      ),
    // The bot rebase sits in the dialog's ⋯ menu (#7282), not its footer.
    find: async (row) => {
      await footerOf(row);
      await openMoreActions(row.page());
      return row.page().getByRole('menuitem', { name: 'Renovate: Rebase' });
    },
    specific: actionError({
      code: 'label_missing',
      message:
        "The rebase label doesn't exist on this repo. Create it there first.",
      locks: true,
    }),
  },
];

function refuse(
  page: Page,
  d: Driver,
  status: number,
  body: Record<string, unknown>,
) {
  return page.route(d.endpoint, (route: Route) =>
    route.fulfill({
      status,
      contentType: 'application/json',
      body: JSON.stringify(body),
    }),
  );
}

// One scan per distinct state (rules/a11y.md), not one per action: the five
// drivers render the same toast and row feedback, so the first driver's scan
// covers the others for those. The locked button sits in different markup per
// driver (a menu item, a row button, a bot row), so every driver scans that
// state once (#1381).
// The one driver whose specific lock keeps a Retry button: that variant is a
// state of its own. The disabled-button variant is the rate-limited state,
// already scanned for every driver.
function firstRetryLockDriver(d: Driver): boolean {
  return d === drivers.find((x) => x.specific && x.retryOnLock);
}

async function axeClean(page: Page) {
  const results = await new AxeBuilder({ page })
    .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
    .analyze();
  expect(results.violations).toEqual([]);
}

for (const d of drivers) {
  test.describe(`${d.name} explains a refusal from the server code`, () => {
    // Bot pull requests are on the Bots page, not the main list (#1192).
    const landing =
      d.name === 'Dependabot: Rebase' || d.name === 'Renovate: Rebase'
        ? '/bots.html'
        : '/pull-requests.html';

    // The whole set runs for one action: the classification is Go's
    // (internal/dashboard/action_refusal_test.go) and the rendering is shared,
    // so the other four get a smoke set that proves each action is wired to it:
    // already merged, rate limited, unknown (the idle failure path) and its
    // specific lock where it has one (Dependabot has none: its GitHub App
    // lock is tested in pull-request-dependabot-action.spec.ts) (#1380).
    const fullSet = d === drivers[0];

    async function start(page: Page) {
      await mockBoard(page, [makePR(d.pr)]);
      return page.locator('#pr-rows .row').first();
    }

    test('already_merged: the row reads Merged and a polite toast says so', async ({
      page,
    }) => {
      await start(page);
      await refuse(page, d, 409, {
        error:
          'forgejo: PATCH x: cannot change state of this pull request, it was already merged',
        code: 'already_merged',
        message: 'This pull request was already merged.',
      });
      await page.goto(landing);
      const row = page.locator('#pr-rows .row').first();

      await d.act(row);

      await expect(row.locator('.row-settled')).toHaveText('Merged');
      const toast = page.locator('#feedback-toasts .feedback-toast');
      await expect(toast).toContainText(`${REPO}#42`);
      await expect(toast).toContainText(/already merged/i);
      await expect(toast).toHaveAttribute('data-kind', 'success');
      await expect(row.locator('.row-feedback')).toHaveCount(0);
      await expect(page.locator('#error-banner')).toHaveCount(0);
      await expect(
        row.getByRole('button', { name: d.button, exact: true }),
      ).toHaveCount(0);
      if (fullSet) await axeClean(page);
    });

    if (fullSet) {
      // The Merged badge is the Passed pill's shape in its own purple (#4406):
      // a merge glyph and the word. axe skips a glyph and files text on a tint
      // as incomplete, so the painted pair is read here too.
      for (const mode of ['light', 'dark', 'forced-colors'] as const) {
        test(`already_merged: the badge wears the Merged pair with a glyph and passes axe in ${mode}`, async ({
          page,
        }) => {
          if (mode === 'forced-colors') {
            await page.emulateMedia({ forcedColors: 'active' });
          } else {
            await page.emulateMedia({ colorScheme: mode });
          }
          await start(page);
          await refuse(page, d, 409, {
            error: 'x',
            code: 'already_merged',
            message: 'This pull request was already merged.',
          });
          await page.goto(landing);
          const row = page.locator('#pr-rows .row').first();
          await d.act(row);

          const badge = row.locator('.row-settled[data-state="merged"]');
          await expect(badge).toHaveText('Merged');
          await expect(badge.locator('svg.merged-glyph')).toHaveAttribute(
            'aria-hidden',
            'true',
          );
          if (mode === 'forced-colors') {
            // The tint is gone, so the 1px edge is all that sets the badge
            // apart from the row (#4455).
            await expect(badge).toHaveCSS('border-top-width', '1px');
            await expect(badge).toHaveCSS('border-top-style', 'solid');
          } else {
            await expect(badge).toHaveCSS(
              'color',
              mode === 'light' ? 'rgb(109, 63, 192)' : 'rgb(183, 155, 240)',
            );
            await expect(badge).toHaveCSS(
              'background-color',
              mode === 'light' ? 'rgb(241, 234, 253)' : 'rgb(36, 26, 58)',
            );
          }
          await axeClean(page);
        });
      }

      test('already_closed: the row reads Closed', async ({ page }) => {
        await start(page);
        await refuse(page, d, 409, {
          error: 'x',
          code: 'already_closed',
          message: 'This pull request was closed without merging.',
        });
        await page.goto(landing);
        const row = page.locator('#pr-rows .row').first();

        await d.act(row);

        await expect(row.locator('.row-settled')).toHaveText('Closed');
        // Closed stays neutral, with no glyph (#4406).
        await expect(row.locator('.row-settled svg')).toHaveCount(0);
        await expect(row.locator('.row-settled')).not.toHaveCSS(
          'color',
          'rgb(109, 63, 192)',
        );
        await expect(page.locator('#feedback-toasts')).toContainText(
          /already closed/i,
        );
      });

      test('an earlier failure line clears once the PR is found merged', async ({
        page,
      }) => {
        await start(page);
        await refuse(page, d, 502, {
          error: 'x: EOF',
          code: 'unknown',
          message: 'EOF',
        });
        await page.goto(landing);
        const row = page.locator('#pr-rows .row').first();
        await d.act(row);
        await expect(row.locator('.row-feedback')).toContainText('EOF');

        await page.unroute(d.endpoint);
        await refuse(page, d, 409, {
          error: 'x',
          code: 'already_merged',
          message: 'This pull request was already merged.',
        });
        await (await d.find(row)).click();
        // Close asks again; the others act straight away.
        const confirm = (await footerOf(row)).getByRole('button', {
          name: 'Confirm close pull request?',
        });
        if (await confirm.isVisible()) await confirm.click();

        await expect(row.locator('.row-settled')).toHaveText('Merged');
        await expect(row.locator('.row-feedback')).toHaveCount(0);
      });
    }

    test('rate_limited: locks with no Retry and says when it resets, from resetsAt', async ({
      page,
    }) => {
      await start(page);
      await refuse(page, d, 429, {
        error: 'github: rate limit exceeded',
        code: 'rate_limited',
        message:
          "The forge's API rate limit is reached. Try again once it resets.",
        resetsAt: new Date(Date.now() + 20 * 60000).toISOString(),
      });
      await page.goto(landing);
      const row = page.locator('#pr-rows .row').first();

      await d.act(row);

      await expectLocked(d, row, [/rate limit reached/i, /in \d+ min/]);
      await expect(row.getByRole('button', { name: 'Retry' })).toHaveCount(0);
      await expect(
        page.locator('#feedback-toasts .feedback-toast[data-kind="error"]'),
      ).toBeVisible();
      await axeClean(page);
    });

    if (fullSet) {
      test('permission: locks with no Retry and points to Settings', async ({
        page,
      }) => {
        await start(page);
        await refuse(page, d, 403, {
          error: 'github: Forbidden',
          code: 'permission',
          message:
            'Missing permission — reconnect the account or check the App permissions in Settings.',
        });
        await page.goto(landing);
        const row = page.locator('#pr-rows .row').first();

        await d.act(row);

        await expectLocked(d, row, [/App permissions in Settings/]);
        await expect(row.getByRole('button', { name: 'Retry' })).toHaveCount(0);
      });
    }

    test('unknown: shows the forge text and keeps the action clickable', async ({
      page,
    }) => {
      await start(page);
      await refuse(page, d, 502, {
        error: 'x: EOF',
        code: 'unknown',
        message: 'EOF',
      });
      await page.goto(landing);
      const row = page.locator('#pr-rows .row').first();

      await d.act(row);

      await expect(row.locator('.row-feedback')).toContainText('EOF');
      // The row's line carries it at once, beside the toast.
      await expect(row.locator('.row-feedback-text')).toBeVisible();
      const button = await d.find(row);
      await expect(button).toBeEnabled();
      await expect(button).not.toHaveAttribute('aria-disabled', 'true');
      await expect(page.locator('#feedback-toasts')).toContainText('EOF');
      // An unlocked failure is an error toast, not a page banner (the update
      // branch spec asserted this before its 502 test moved here, #1380).
      await expect(
        page.locator('#feedback-toasts .feedback-toast[data-kind="error"]'),
      ).toBeVisible();
      await expect(page.locator('#error-banner')).toHaveCount(0);
      await expect(page.locator('#status-banner')).toHaveCount(0);
      if (fullSet) await axeClean(page);
    });

    if (fullSet) {
      test('a refusal with no code is treated as unknown and never says only "failed"', async ({
        page,
      }) => {
        await start(page);
        await refuse(page, d, 409, { error: 'x: something the forge said' });
        await page.goto(landing);
        const row = page.locator('#pr-rows .row').first();

        await d.act(row);

        // The raw string stays in the server log (#752): one plain sentence.
        await expect(row.locator('.row-feedback')).toContainText(
          'The forge refused this action and gave no reason.',
        );
        await expect(row.locator('.row-feedback')).not.toContainText(
          'something the forge said',
        );
        await expect(await d.find(row)).toBeEnabled();
      });
    }

    if (d.specific) {
      const specific = d.specific;
      test(`${specific.code}: the server reason shows and the action locks`, async ({
        page,
      }) => {
        await start(page);
        await refuse(page, d, 409, {
          error: 'x',
          code: specific.code,
          message: specific.message,
        });
        await page.goto(landing);
        const row = page.locator('#pr-rows .row').first();

        await d.act(row);

        await expect(row.locator('.row-feedback')).toContainText(
          specific.message,
        );
        if (d.retryOnLock) {
          // The button sits beside the Behind chip on the row (#7280), so the
          // Retry that replaces it does too.
          await expect(
            row.getByRole('button', { name: 'Retry' }),
          ).toBeVisible();
          await expect(
            row.getByRole('button', { name: d.button, exact: true }),
          ).toHaveCount(0);
        } else {
          await expectLocked(d, row, [specific.message]);
        }
        // Only the Retry variant is a state the other scans don't reach.
        if (firstRetryLockDriver(d)) await axeClean(page);
      });
    }
  });
}

test.describe('Enable auto-merge with a transient refusal', () => {
  test('checks_pending keeps the button clickable: trying again once checks settle can work', async ({
    page,
  }) => {
    await mockBoard(page, [makePR()]);
    await page.route('**/api/v1/pull-requests/auto-merge', (route: Route) =>
      route.fulfill({
        status: 502,
        contentType: 'application/json',
        body: JSON.stringify({
          error: 'github: graphql: Pull request is in unstable status',
          code: 'checks_pending',
          message:
            'GitHub reports this pull request as unstable: a non-required check is still running or has failed. Try again once it settles.',
        }),
      }),
    );
    await page.goto('/pull-requests.html');
    const row = page.locator('#pr-rows .row').first();
    await viaActionsDialog(row, () => autoMergeSwitch(row.page()).click());

    await expect(row.locator('.row-feedback')).toContainText(
      'Try again once it settles',
    );
    // The toast says it in words, never with the raw GraphQL text (#621).
    const toast = page.locator(
      '#feedback-toasts .feedback-toast[data-kind="error"]',
    );
    await expect(toast).toContainText(
      'a non-required check is still running or has failed',
    );
    await expect(toast).not.toContainText('graphql');
    await footerOf(row);
    await expect(autoMergeSwitch(page)).toBeEnabled();
  });

  test('ready_to_merge points to Merge and locks', async ({ page }) => {
    await mockBoard(page, [makePR()]);
    await page.route('**/api/v1/pull-requests/auto-merge', (route: Route) =>
      route.fulfill({
        status: 502,
        contentType: 'application/json',
        body: JSON.stringify({
          error: 'github: graphql: Pull request is in clean status',
          code: 'ready_to_merge',
          message:
            "This pull request is already ready to merge, so there's nothing for auto-merge to wait for. Use Merge instead.",
        }),
      }),
    );
    await page.goto('/pull-requests.html');
    const row = page.locator('#pr-rows .row').first();
    await viaActionsDialog(row, () => autoMergeSwitch(row.page()).click());

    await expect(row.locator('.row-feedback')).toContainText(
      'Use Merge instead',
    );
    // The toast says it in words, never with the raw GraphQL text (#662).
    const toast = page.locator(
      '#feedback-toasts .feedback-toast[data-kind="error"]',
    );
    await expect(toast).toContainText('already ready to merge');
    await expect(toast).not.toContainText('graphql');
    await footerOf(row);
    await expect(autoMergeSwitch(page)).toHaveAttribute(
      'aria-disabled',
      'true',
    );
  });
});
