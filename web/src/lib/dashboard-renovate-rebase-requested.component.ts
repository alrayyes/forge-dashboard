import { beforeEach } from 'vitest';
import { PIPELINE } from '../../../tests/ci-pill-name-helper';
import { dashboardBody } from '../../../tests/dashboard-body-helper';
import * as fakeStream from '../../../tests/fake-stream-helper';
import table from '../../../tests/generated/forge-capabilities.json';
import { rateLimit } from '../../../tests/rate-limit-mock';
import * as settling from '../../../tests/settle-helper';
import {
  AxeBuilder,
  expect,
  type Locator,
  onHarness,
  type Page,
  type Route,
  test,
} from './pipeline-run-output-harness';

// Once a Renovate rebase is requested the pull request offers the cancel and
// no second request: the server lists `cancel_renovate_rebase` instead of
// `renovate_rebase`, and the page draws what the list says.
// https://github.com/alrayyes/forge-dashboard/issues/2748
//
// Moved whole from tests/renovate-rebase-requested.spec.ts (#5931): the Bots
// view only reads what a stand-in server answers. The harness gives the test
// bodies the part of Playwright's API they were written in.

const installFakeStream = onHarness(fakeStream.installFakeStream);
const pushStream = onHarness(fakeStream.pushStream);
const settle = onHarness(settling.settle);

// `forge-health-helper` imports Playwright, so the entry is built here.
const forgeHealth = (
  forge: keyof typeof table.forges,
  { restBudget }: { restBudget?: ReturnType<typeof rateLimit> } = {},
) => ({
  forge,
  reachable: true,
  repoCount: 1,
  capabilities: { ...table.forges[forge] },
  ...(restBudget ? { rateLimits: [{ name: 'rest', ...restBudget }] } : {}),
});

// `actions-dialog-helper` imports Playwright too: the parts used here.
const detailsDialog = (page: Page) =>
  page.getByRole('dialog', { name: /^Pull request details/ });

async function openActionsDialog(row: Locator) {
  await row.getByRole('button', { name: /^#\d+ / }).click();
  const dialog = detailsDialog(row.page());
  await expect(dialog).toBeVisible();
  return dialog;
}

async function closeActionsDialog(dialog: Locator) {
  await dialog.getByRole('button', { name: 'Close details' }).click();
  await expect(dialog).toBeHidden();
}

const moreActions = (page: Page) =>
  detailsDialog(page).getByRole('button', { name: 'More actions' });

async function chooseFromMenu(page: Page, name: string) {
  await moreActions(page).click();
  await page.getByRole('menuitem', { name }).click();
}

// Opens the ⋯ menu if it is closed, so a run of checks can follow.
async function openMoreActions(page: Page) {
  const button = moreActions(page);
  // No actions for it, no button: the checks that follow find nothing.
  if (button.all().length === 0) return;
  if ((await button.one()).getAttribute('aria-expanded') !== 'true')
    await button.click();
}

// The filters start shut, as they do for a new reader.
beforeEach(() => document.documentElement.removeAttribute('data-filters-open'));

const REQUEST = { action: 'bot_rebase' };
const CANCEL = { action: 'cancel_bot_rebase' };

const BOT_REQUEST = {
  bot: 'renovate',
  action: 'rebase',
  phase: 'queued',
  requestedAt: new Date().toISOString(),
  expiresAt: new Date(Date.now() + 10 * 60_000).toISOString(),
};

function makePR(
  rebase: Record<string, unknown> | null,
  extra: Record<string, unknown> = {},
) {
  return {
    forge: 'forgejo',
    repo: 'alrayyes/scaffold-python-cli',
    number: 77,
    title: 'Update dependency foo to v2',
    url: 'https://example.com/77',
    author: 'renovate[bot]',
    kind: 'dependency',
    draft: false,
    ci: 'success',
    labels: [],
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
    mergeStatus: 'mergeable',
    allowedActions: [
      { action: 'merge' },
      { action: 'close' },
      ...(rebase ? [rebase] : []),
    ],
    ...extra,
  };
}

type State = {
  // Pins the snapshot's time, so a refresh can answer with the very snapshot
  // the page already holds, as a cooldown answer does.
  at?: string;
  rebase: Record<string, unknown> | null;
  extra?: Record<string, unknown>;
};

async function serve(
  page: Page,
  state: State,
  forge: Record<string, unknown> = {},
) {
  const answer = (route: Route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify(
        dashboardBody({
          generatedAt: state.at ?? new Date().toISOString(),
          forges: [forgeHealth('forgejo', forge)],
          pullRequests: [makePR(state.rebase, state.extra)],
          issues: [],
        }),
      ),
    });
  // The live stream is refused: it errors and never opens.
  await page.addInitScript(() => {
    window.EventSource = class extends EventTarget {
      readyState = 0;
      onerror: ((e: Event) => void) | null = null;
      constructor() {
        super();
        queueMicrotask(() => {
          const error = new Event('error');
          this.onerror?.(error);
          this.dispatchEvent(error);
        });
      }
      close() {}
    } as unknown as typeof EventSource;
  });
  await page.route('**/api/v1/dashboard*', answer);
  await page.route('**/api/v1/dashboard/refresh*', answer);
}

const rowOf = (page: Page) => page.locator('#pr-rows .row').first();

const openRow = async (page: Page) => {
  await page.goto('/bots.html');
  const row = rowOf(page);
  await expect(row).toBeVisible();
  return row;
};

const open = async (page: Page) => openActionsDialog(await openRow(page));

const CANCEL_NAME = 'Cancel Renovate rebase';
const REQUEST_NAME = 'Renovate: Rebase';

test.describe('A requested Renovate rebase offers only the cancel (#2748)', () => {
  test('the row draws the cancel and no request button', async ({ page }) => {
    await serve(page, { rebase: CANCEL, extra: { botRequest: BOT_REQUEST } });
    const row = await openRow(page);

    await expect(row.getByRole('button', { name: CANCEL_NAME })).toBeVisible();
    await expect(row.getByRole('button', { name: REQUEST_NAME })).toHaveCount(
      0,
    );
    await expect(row.locator('.row-action-note-reason')).toHaveCount(0);
  });

  test('the dialog draws the cancel and no request button', async ({
    page,
  }) => {
    await serve(page, { rebase: CANCEL, extra: { botRequest: BOT_REQUEST } });
    const dialog = await open(page);

    await openMoreActions(page);
    await expect(
      page.getByRole('menuitem', { name: CANCEL_NAME }),
    ).toBeVisible();
    await openMoreActions(page);
    await expect(
      page.getByRole('menuitem', { name: REQUEST_NAME }),
    ).toHaveCount(0);
    await expect(
      dialog.getByRole('button', { name: /Rebase requested/ }),
    ).toHaveCount(0);
    await expect(dialog.locator('.row-action-note-reason')).toHaveCount(0);
    expect(await dialog.innerText()).not.toContain('already requested');
  });

  test('cancelling posts for that pull request and takes the list the server sends next', async ({
    page,
  }) => {
    let posted: unknown = null;
    const state: State = { rebase: CANCEL };
    await page.route(
      '**/api/v1/pull-requests/bot-rebase/cancel',
      (route: Route) => {
        posted = route.request().postDataJSON();
        // The box is clear, so the next snapshot offers the request again.
        state.rebase = REQUEST;
        return route.fulfill({ status: 204 });
      },
    );
    await serve(page, state);
    await open(page);

    await chooseFromMenu(page, CANCEL_NAME);

    await expect
      .poll(() => posted)
      .toEqual({
        forge: 'forgejo',
        fullName: 'alrayyes/scaffold-python-cli',
        number: 77,
      });
    await settle(page);
    await openMoreActions(page);
    await expect(
      page.getByRole('menuitem', { name: REQUEST_NAME }),
    ).toBeVisible();
    await expect(page.getByRole('menuitem', { name: CANCEL_NAME })).toHaveCount(
      0,
    );
  });

  test('a refresh that fails after the cancel does not leave Cancelling… on the board', async ({
    page,
  }) => {
    let cancelled = false;
    await serve(page, { rebase: CANCEL, extra: { botRequest: BOT_REQUEST } });
    await page.route('**/api/v1/dashboard/refresh*', (route: Route) =>
      cancelled
        ? route.fulfill({ status: 500, body: 'down' })
        : route.fallback(),
    );
    await page.route(
      '**/api/v1/pull-requests/bot-rebase/cancel',
      (route: Route) => {
        cancelled = true;
        return route.fulfill({ status: 204 });
      },
    );
    const row = await openRow(page);

    await row.getByRole('button', { name: CANCEL_NAME }).click();

    await expect(row.getByRole('button', { name: 'Cancelling…' })).toHaveCount(
      0,
    );
  });

  test('a refresh that fails after the cancel does not draw the cancel again from the old snapshot', async ({
    page,
  }) => {
    let cancelled = false;
    await serve(page, { rebase: CANCEL, extra: { botRequest: BOT_REQUEST } });
    await page.route('**/api/v1/dashboard/refresh*', (route: Route) =>
      cancelled
        ? route.fulfill({ status: 500, body: 'down' })
        : route.fallback(),
    );
    await page.route(
      '**/api/v1/pull-requests/bot-rebase/cancel',
      (route: Route) => {
        cancelled = true;
        return route.fulfill({ status: 204 });
      },
    );
    const row = await openRow(page);

    await row.getByRole('button', { name: CANCEL_NAME }).click();

    await expect(row.getByRole('button', { name: 'Cancelling…' })).toHaveCount(
      0,
    );
    await settle(page);
    await expect(row.getByRole('button', { name: CANCEL_NAME })).toHaveCount(0);
  });

  test('a refresh that repeats the old snapshot after the cancel does not draw the cancel again', async ({
    page,
  }) => {
    await serve(page, {
      at: new Date().toISOString(),
      rebase: CANCEL,
      extra: { botRequest: BOT_REQUEST },
    });
    await page.route(
      '**/api/v1/pull-requests/bot-rebase/cancel',
      (route: Route) => route.fulfill({ status: 204 }),
    );
    const row = await openRow(page);

    await row.getByRole('button', { name: CANCEL_NAME }).click();
    await expect(row.getByRole('button', { name: 'Cancelling…' })).toHaveCount(
      0,
    );
    await settle(page);

    await expect(row.getByRole('button', { name: CANCEL_NAME })).toHaveCount(0);
  });

  test('a rebase requested again after a cancel whose refresh failed offers the cancel again', async ({
    page,
  }) => {
    const state: State = {
      rebase: CANCEL,
      extra: { botRequest: BOT_REQUEST },
    };
    let down = false;
    await serve(page, state);
    await page.route('**/api/v1/dashboard/refresh*', (route: Route) =>
      down ? route.fulfill({ status: 500, body: 'down' }) : route.fallback(),
    );
    await page.route(
      '**/api/v1/pull-requests/bot-rebase/cancel',
      (route: Route) => {
        down = true;
        return route.fulfill({ status: 204 });
      },
    );
    const row = await openRow(page);
    await row.getByRole('button', { name: CANCEL_NAME }).click();
    await expect(row.getByRole('button', { name: 'Cancelling…' })).toHaveCount(
      0,
    );
    await settle(page);
    await expect(row.getByRole('button', { name: CANCEL_NAME })).toHaveCount(0);

    // The forge took the cancel, then someone ticked the box again.
    down = false;
    state.rebase = REQUEST;
    state.extra = {};
    await page.locator('#force-refresh-button').click();
    const dialog = await openActionsDialog(row);
    await openMoreActions(page);
    await expect(
      page.getByRole('menuitem', { name: REQUEST_NAME }),
    ).toBeVisible();
    await closeActionsDialog(dialog);
    state.rebase = CANCEL;
    state.extra = { botRequest: BOT_REQUEST };
    await page.locator('#force-refresh-button').click();

    await expect(row.getByRole('button', { name: CANCEL_NAME })).toBeVisible();
  });

  test('a refused cancel says why and keeps the cancel', async ({ page }) => {
    await page.route(
      '**/api/v1/pull-requests/bot-rebase/cancel',
      (route: Route) =>
        route.fulfill({
          status: 409,
          contentType: 'application/json',
          body: JSON.stringify({
            error: 'Renovate already cleared the box.',
            code: 'already_up_to_date',
            message: 'Renovate already cleared the box.',
          }),
        }),
    );
    await serve(page, { rebase: CANCEL });
    const row = await openRow(page);

    await row.getByRole('button', { name: CANCEL_NAME }).click();

    await expect(row.locator('.row-feedback-text')).toContainText(
      'Renovate already cleared the box.',
    );
  });

  // A request with no box to clear (the label, or a command still queued) has
  // no way back, so the list holds neither action and the wait chip stays.
  test('a request with no cancel draws neither button and keeps the chip', async ({
    page,
  }) => {
    await serve(page, { rebase: null, extra: { botRequest: BOT_REQUEST } });
    const dialog = await open(page);

    await openMoreActions(page);
    await expect(
      page.getByRole('menuitem', { name: REQUEST_NAME }),
    ).toHaveCount(0);
    await openMoreActions(page);
    await expect(page.getByRole('menuitem', { name: CANCEL_NAME })).toHaveCount(
      0,
    );
    await expect(dialog.locator('.row-action-note-reason')).toHaveCount(0);
    await expect(rowOf(page).locator('.wait-chip').first()).toBeVisible();
  });

  test('when the box is cleared the next snapshot offers the rebase again, without a reload', async ({
    page,
  }) => {
    const state: State = { rebase: CANCEL };
    await serve(page, state);
    const dialog = await open(page);
    await openMoreActions(page);
    await expect(
      page.getByRole('menuitem', { name: CANCEL_NAME }),
    ).toBeVisible();

    state.rebase = REQUEST;
    await closeActionsDialog(dialog);
    await page.locator('#force-refresh-button').click();
    await openActionsDialog(rowOf(page));

    await openMoreActions(page);
    await expect(
      page.getByRole('menuitem', { name: REQUEST_NAME }),
    ).toBeVisible();
    await openMoreActions(page);
    await expect(page.getByRole('menuitem', { name: CANCEL_NAME })).toHaveCount(
      0,
    );
  });

  test('a rate-limited forge draws no Renovate control', async ({ page }) => {
    const resetsAt = new Date(Date.now() + 12 * 60_000).toISOString();
    await serve(
      page,
      { rebase: null },
      { restBudget: rateLimit(5000, 0, resetsAt) },
    );
    const row = await openRow(page);
    // The read-only controls are drawn, so a missing Renovate control is not
    // just a row that had not rendered.
    await expect(row.getByRole('button', PIPELINE)).toBeVisible();

    await expect(row.getByRole('button', { name: REQUEST_NAME })).toHaveCount(
      0,
    );
    await expect(row.getByRole('button', { name: CANCEL_NAME })).toHaveCount(0);
  });

  test('an unrequested rebase still posts for that pull request', async ({
    page,
  }) => {
    let posted: unknown = null;
    await page.route('**/api/v1/pull-requests/bot-rebase', (route: Route) => {
      posted = route.request().postDataJSON();
      return route.fulfill({ status: 204 });
    });
    await serve(page, { rebase: REQUEST });
    await open(page);

    await chooseFromMenu(page, REQUEST_NAME);

    await expect
      .poll(() => posted)
      .toEqual({
        forge: 'forgejo',
        fullName: 'alrayyes/scaffold-python-cli',
        number: 77,
        action: 'rebase',
      });
  });

  // A refused cancel (a token that can't edit the description) is a lock with
  // its reason, not an enabled button that fails again the same way.
  test('a permission-refused cancel draws a locked cancel with the reason', async ({
    page,
  }) => {
    await page.route(
      '**/api/v1/pull-requests/bot-rebase/cancel',
      (route: Route) =>
        route.fulfill({
          status: 403,
          contentType: 'application/json',
          body: JSON.stringify({
            error: 'The token cannot edit this description.',
            code: 'permission',
            message: 'The token cannot edit this description.',
          }),
        }),
    );
    await serve(page, { rebase: CANCEL });
    const row = await openRow(page);

    await row.getByRole('button', { name: CANCEL_NAME }).click();

    // Exact: the info button beside it is "Why <name> is locked".
    const locked = row.getByRole('button', { name: CANCEL_NAME, exact: true });
    await expect(locked).toHaveAttribute('aria-disabled', 'true');
    await expect(locked).toHaveAccessibleDescription(
      /The token cannot edit this description/,
    );
  });

  test('a rate-limited forge draws no cancel either', async ({ page }) => {
    const resetsAt = new Date(Date.now() + 12 * 60_000).toISOString();
    await serve(
      page,
      { rebase: CANCEL, extra: { botRequest: BOT_REQUEST } },
      { restBudget: rateLimit(5000, 0, resetsAt) },
    );
    const row = await openRow(page);
    await expect(row.getByRole('button', PIPELINE)).toBeVisible();

    await expect(row.getByRole('button', { name: CANCEL_NAME })).toHaveCount(0);
  });

  // The request turns into the cancel when the next snapshot lands. A keyboard
  // user who pressed Enter on the request keeps their place in the row.
  test('keyboard: focus moves to the cancel when the request turns into it', async ({
    page,
  }) => {
    await page.route('**/api/v1/pull-requests/bot-rebase', (route: Route) =>
      route.fulfill({ status: 204 }),
    );
    // Merge is the primary action of a behind, mergeable pull request, so the
    // rebase sits beside it on the row.
    const withMerge = (action: Record<string, unknown>) => [
      { action: 'merge', primary: true },
      { action: 'close' },
      action,
    ];
    const state: State = {
      rebase: REQUEST,
      extra: { behind: true, allowedActions: withMerge(REQUEST) },
    };
    await serve(page, state);
    // After serve, so this stream, which connects, is the one the page gets.
    await installFakeStream(page);
    const row = await openRow(page);

    await row.getByRole('button', { name: REQUEST_NAME }).focus();
    await page.keyboard.press('Enter');
    // The row's chip says it; focus moved there when the button went.
    await expect(row.locator('.wait-chip')).toBeFocused();

    const pr = makePR(CANCEL, {
      behind: true,
      botRequest: BOT_REQUEST,
      allowedActions: withMerge(CANCEL),
    });
    await pushStream(
      page,
      dashboardBody({
        generatedAt: new Date().toISOString(),
        forges: [forgeHealth('forgejo')],
        pullRequests: [pr],
        issues: [],
      }),
    );

    const cancel = row.getByRole('button', { name: CANCEL_NAME });
    await expect(cancel).toBeVisible();
    await expect(cancel).toBeFocused();
  });

  // The cancel redraws as a pending button while it posts, then the request
  // button returns. A keyboard user stays on the control through both swaps.
  test('keyboard: focus stays through the cancel and lands on the returning request', async ({
    page,
  }) => {
    const withMerge = (action: Record<string, unknown>) => [
      { action: 'merge', primary: true },
      { action: 'close' },
      action,
    ];
    const state: State = {
      rebase: CANCEL,
      extra: {
        behind: true,
        botRequest: BOT_REQUEST,
        allowedActions: withMerge(CANCEL),
      },
    };
    await page.route(
      '**/api/v1/pull-requests/bot-rebase/cancel',
      async (route: Route) => {
        await new Promise((resolve) => setTimeout(resolve, 300));
        state.rebase = REQUEST;
        state.extra = { behind: true, allowedActions: withMerge(REQUEST) };
        return route.fulfill({ status: 204 });
      },
    );
    await serve(page, state);
    const row = await openRow(page);

    const cancel = row.getByRole('button', { name: CANCEL_NAME });
    await cancel.focus();
    await page.keyboard.press('Enter');

    // While posting, the pending cancel still holds the focus.
    await expect(
      row.getByRole('button', { name: 'Cancelling…' }),
    ).toBeFocused();
    await expect(row.getByRole('button', { name: REQUEST_NAME })).toBeFocused();
  });

  test(`has no axe violations with the cancel (light and dark)`, async ({
    page,
  }) => {
    for (const scheme of ['light', 'dark'] as const) {
      await test.step(`${scheme}`, async () => {
        await page.emulateMedia({ colorScheme: scheme });

        await serve(page, {
          rebase: CANCEL,
          extra: { botRequest: BOT_REQUEST },
        });

        await open(page);

        await openMoreActions(page);
        await expect(
          page.getByRole('menuitem', { name: CANCEL_NAME }),
        ).toBeVisible();

        expect(
          (
            await new AxeBuilder({ page })
              .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
              .analyze()
          ).violations,
        ).toEqual([]);
      });
    }
  });

  test('has no axe violations with the cancel at 390px', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await serve(page, { rebase: CANCEL, extra: { botRequest: BOT_REQUEST } });
    await open(page);
    await openMoreActions(page);
    await expect(
      page.getByRole('menuitem', { name: CANCEL_NAME }),
    ).toBeVisible();

    expect(
      (
        await new AxeBuilder({ page })
          .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
          .analyze()
      ).violations,
    ).toEqual([]);
  });
});
