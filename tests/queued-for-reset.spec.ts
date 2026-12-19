import AxeBuilder from '@axe-core/playwright';
import { expect, type Page, type Route } from '@playwright/test';
import {
  actionsFooter,
  closeActionsDialog,
  openActionsDialog,
} from './actions-dialog-helper';
import { dashboardBody } from './dashboard-body-helper';
import { forgeHealth } from './forge-health-helper';
import { rateLimit } from './rate-limit-mock';
import { test } from './server-fixture';

// #756: while a forge is rate limited (read-only, #755), a behind pull
// request can queue Update branch (or a bot rebase) to run at the reset. The
// server keeps the queue (api/openapi.yaml, /api/v1/queued-actions); the page
// offers the control, shows the queued line with Cancel, and says
// when it ran or why it didn't. Merge and Close are never
// queueable.

type Queued = {
  id: string;
  action: string;
  forge: string;
  fullName: string;
  number: number;
  status: 'queued' | 'done' | 'skipped' | 'failed';
  runAt: string;
  createdAt: string;
  finishedAt?: string;
  code?: string;
  message?: string;
};

const RESET = new Date(Date.now() + 20 * 60_000).toISOString();

function makePR(overrides: Record<string, unknown> = {}) {
  return {
    forge: 'github',
    repo: 'alrayyes/forge-dashboard',
    number: 42,
    title: 'A pull request',
    url: 'https://example.com/42',
    author: 'ryankes',
    draft: false,
    ci: 'success',
    labels: [],
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
    mergeStatus: 'mergeable',
    behind: true,
    kind: 'regular',
    ...overrides,
  };
}

const limited = () =>
  forgeHealth('github', {
    restBudget: rateLimit(5000, 0, RESET),
    graphqlBudget: rateLimit(5000, 0, RESET),
  });
const healthy = () => forgeHealth('github');

type State = { queuedActions: Queued[]; posts: unknown[]; deletes: string[] };

// Mocks the snapshot with the queue riding along, and the three queue calls.
async function setup(
  page: Page,
  forge: Record<string, unknown> | Record<string, unknown>[],
  pr: Record<string, unknown>,
) {
  const state: State = { queuedActions: [], posts: [], deletes: [] };
  const snapshot = () =>
    JSON.stringify(
      dashboardBody({
        generatedAt: new Date().toISOString(),
        forges: Array.isArray(forge) ? forge : [forge],
        pullRequests: [
          {
            ...pr,
            queued:
              state.queuedActions.find(
                (q) => q.status === 'queued' && q.number === pr.number,
              ) ?? null,
          },
        ],
        issues: [],
        queuedActions: state.queuedActions,
      }),
    );
  await page.route('**/api/v1/dashboard/stream*', (route: Route) =>
    route.abort(),
  );
  await page.route(/\/api\/v1\/dashboard(\/refresh)?(\?.*)?$/, (route: Route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: snapshot(),
    }),
  );
  await page.route('**/api/v1/queued-actions', (route: Route) => {
    if (route.request().method() !== 'POST') return route.fallback();
    const body = route.request().postDataJSON();
    state.posts.push(body);
    const item: Queued = {
      id: 'q1',
      action: body.action,
      forge: body.forge,
      fullName: body.fullName,
      number: body.number,
      status: 'queued',
      runAt: RESET,
      createdAt: new Date().toISOString(),
    };
    state.queuedActions = [item];
    return route.fulfill({
      status: 201,
      contentType: 'application/json',
      body: JSON.stringify(item),
    });
  });
  await page.route('**/api/v1/queued-actions/*', (route: Route) => {
    if (route.request().method() !== 'DELETE') return route.fallback();
    state.deletes.push(route.request().url().split('/').pop() ?? '');
    state.queuedActions = [];
    return route.fulfill({ status: 204 });
  });
  return state;
}

const row = (page: Page) => page.locator('#pr-rows .row').first();
const TAGS = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'];

test.describe('queue a safe action for the rate limit reset (#756)', () => {
  test('no Queue button while another host of the kind is unreachable', async ({
    page,
  }) => {
    await setup(
      page,
      [forgeHealth('github', { reachable: false }), limited()],
      makePR(),
    );
    await page.goto('/pull-requests.html');

    await expect(row(page)).toBeVisible();
    await expect(
      row(page).getByRole('button', { name: /^Queue / }),
    ).toHaveCount(0);
  });

  test('a behind pull request on a limited forge offers Queue for the reset, never Merge or Close', async ({
    page,
  }) => {
    await setup(page, limited(), makePR());
    await page.goto('/pull-requests.html');

    await expect(
      row(page).getByRole('button', {
        name: /^Queue update for \d{1,2}:\d{2}/,
      }),
    ).toBeVisible();
    for (const name of ['Merge', 'Close', 'Update branch'])
      await expect(
        row(page).getByRole('button', { name, exact: true }),
      ).toHaveCount(0);
    await expect(
      row(page).getByRole('button', { name: /Queue .*(merge|close)/i }),
    ).toHaveCount(0);
  });

  test('queueing stores it, and the row says it is queued with Cancel', async ({
    page,
  }) => {
    const state = await setup(page, limited(), makePR());
    await page.goto('/pull-requests.html');

    await row(page)
      .getByRole('button', { name: /^Queue update for/ })
      .click();

    await expect.poll(() => state.posts.length).toBe(1);
    expect(state.posts[0]).toEqual({
      action: 'update_branch',
      forge: 'github',
      fullName: 'alrayyes/forge-dashboard',
      number: 42,
    });
    // The row's waiting chip (#1229) carries it, with Cancel inside.
    const chip = row(page).locator('.wait-chip');
    await expect(chip.locator('.wait-chip-label')).toHaveText(
      /^Queued · \d{1,2}:\d{2}$/,
    );
    await expect(chip.locator('.wait-chip-detail')).toContainText(/Resets in/);
    await expect(
      chip.getByRole('button', { name: /^Cancel queued update for/ }),
    ).toBeVisible();
    await expect(
      row(page).getByRole('button', { name: /^Queue update for/ }),
    ).toHaveCount(0);
  });

  test('an action already queued on the server shows on its row with Cancel, and Cancel from the row removes it', async ({
    page,
  }) => {
    const state = await setup(page, limited(), makePR());
    state.queuedActions = [
      {
        id: 'q1',
        action: 'update_branch',
        forge: 'github',
        fullName: 'alrayyes/forge-dashboard',
        number: 42,
        status: 'queued',
        runAt: RESET,
        createdAt: new Date().toISOString(),
      },
    ];
    await page.goto('/pull-requests.html');

    const chip = row(page).locator('.wait-chip');
    await expect(chip.locator('.wait-chip-label')).toHaveText(
      /^Queued · \d{1,2}:\d{2}$/,
    );
    await chip
      .getByRole('button', { name: /^Cancel queued update for/ })
      .click();

    await expect.poll(() => state.deletes).toEqual(['q1']);
    await expect(row(page).locator('.wait-chip')).toHaveCount(0);
    await expect(
      row(page).getByRole('button', { name: /^Queue update for/ }),
    ).toBeVisible();
  });

  test('Cancel removes it and the control returns', async ({ page }) => {
    const state = await setup(page, limited(), makePR());
    await page.goto('/pull-requests.html');
    await row(page)
      .getByRole('button', { name: /^Queue update for/ })
      .click();
    await expect(row(page).locator('.wait-chip')).toBeVisible();

    await row(page)
      .getByRole('button', { name: /^Cancel queued update/ })
      .click();

    await expect.poll(() => state.deletes).toEqual(['q1']);
    await expect(row(page).locator('.wait-chip')).toHaveCount(0);
    await expect(
      row(page).getByRole('button', { name: /^Queue update for/ }),
    ).toBeVisible();
  });

  test('a bot pull request queues its rebase', async ({ page }) => {
    // Which page lists it doesn't matter here; what the server offers does.
    const state = await setup(
      page,
      limited(),
      makePR({
        author: 'dependabot',
        title: 'Bump foo from 1 to 2',
        allowedActions: [{ action: 'bot_rebase' }, { action: 'bot_recreate' }],
      }),
    );
    await page.goto('/pull-requests.html');

    await row(page)
      .getByRole('button', { name: /^Queue rebase for \d/ })
      .click();
    await expect.poll(() => state.posts.length).toBe(1);
    expect(state.posts[0]).toMatchObject({ action: 'bot_rebase' });
  });

  test('it is not offered where the action isn’t: a forge with budget, a pull request that is not behind', async ({
    page,
  }) => {
    await setup(page, healthy(), makePR());
    await page.goto('/pull-requests.html');
    await expect(row(page).getByRole('button', { name: /^Queue/ })).toHaveCount(
      0,
    );
    // Update branch sits beside the Behind chip, on the row and in the pop-up
    // (#7280).
    await expect(
      row(page).getByRole('button', { name: 'Update branch' }),
    ).toBeVisible();
    const dialog = await openActionsDialog(row(page));
    await expect(
      dialog.locator('.behind-widget').getByRole('button', {
        name: 'Update branch',
      }),
    ).toBeVisible();
    await closeActionsDialog(dialog);

    // The second state replaces the first on the same page, so this one needs a
    // second load; the routes go in first, so it is the only extra one.
    await setup(page, limited(), makePR({ behind: false }));
    await page.reload();
    await expect(row(page).getByRole('button', { name: /^Queue/ })).toHaveCount(
      0,
    );
  });

  test('an outcome arrives as a polite toast, with why when it was skipped', async ({
    page,
  }) => {
    const state = await setup(page, limited(), makePR());
    await page.goto('/pull-requests.html');
    await expect(
      row(page).getByRole('button', { name: /^Queue update for/ }),
    ).toBeVisible();

    state.queuedActions = [
      {
        id: 'q9',
        action: 'update_branch',
        forge: 'github',
        fullName: 'alrayyes/forge-dashboard',
        number: 42,
        status: 'skipped',
        runAt: RESET,
        createdAt: new Date().toISOString(),
        finishedAt: new Date().toISOString(),
        code: 'already_merged',
        message: 'Already merged',
      },
    ];
    await page.locator('#force-refresh-button').click();

    await expect(
      page.locator('#feedback-toasts .feedback-toast'),
    ).toContainText('Already merged');
    await expect(page.locator('#feedback-live')).toContainText(
      'Already merged',
    );
    await expect(
      page.locator('#feedback-toasts .feedback-toast'),
    ).toContainText(/Update branch skipped: Already merged/);
  });

  // #5431: the queued run stores the forge refusal's own sentence, so the toast
  // names the missing permission, not "check your token".
  test('a queued update refused for a missing permission shows the server sentence in the toast (#5431)', async ({
    page,
  }) => {
    const sentence =
      "GitHub won't let this app update a branch that changes workflow files. The app needs the Workflows permission, or update the branch by hand.";
    const state = await setup(page, limited(), makePR());
    await page.goto('/pull-requests.html');
    await expect(
      row(page).getByRole('button', { name: /^Queue update for/ }),
    ).toBeVisible();

    state.queuedActions = [
      {
        id: 'q10',
        action: 'update_branch',
        forge: 'github',
        fullName: 'alrayyes/forge-dashboard',
        number: 42,
        status: 'failed',
        runAt: RESET,
        createdAt: new Date().toISOString(),
        finishedAt: new Date().toISOString(),
        code: 'permission',
        message: sentence,
      },
    ];
    await page.locator('#force-refresh-button').click();

    await expect(
      page.locator('#feedback-toasts .feedback-toast'),
    ).toContainText('needs the Workflows permission');
    await expect(
      page.locator('#feedback-toasts .feedback-toast'),
    ).toContainText(`Update branch failed: ${sentence}`);
  });

  // #6432: the Cancel is pending at once, sends once, and an accepted one hides
  // the queued action before the next read, which still lists it here.
  const seedQueued = (state: State) => {
    state.queuedActions = [
      {
        id: 'q1',
        action: 'update_branch',
        forge: 'github',
        fullName: 'alrayyes/forge-dashboard',
        number: 42,
        status: 'queued',
        runAt: RESET,
        createdAt: new Date().toISOString(),
      },
    ];
  };

  test('Cancel is pending at once, sends once, and an accepted cancel hides the chip before the re-read (#6432)', async ({
    page,
  }) => {
    const state = await setup(page, limited(), makePR());
    seedQueued(state);
    let release!: () => void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const sent: string[] = [];
    await page.route('**/api/v1/queued-actions/*', async (route: Route) => {
      if (route.request().method() !== 'DELETE') return route.fallback();
      sent.push(route.request().url());
      await gate;
      // The snapshot keeps listing it: only the page's own state hides it.
      return route.fulfill({ status: 204 });
    });
    await page.goto('/pull-requests.html');

    const cancel = row(page).getByRole('button', {
      name: /^Cancel queued update for/,
    });
    await cancel.focus();
    await cancel.click();

    const pending = row(page).getByRole('button', {
      name: /^Cancelling queued update for/,
    });
    await expect(pending).toHaveText('Cancelling…');
    await expect(pending).toHaveAttribute('aria-disabled', 'true');
    await expect(pending).toBeFocused();
    await pending.click({ force: true });
    expect(sent).toHaveLength(1);

    expect(
      (await new AxeBuilder({ page }).withTags(TAGS).analyze()).violations,
    ).toEqual([]);

    release();
    await expect(row(page).locator('.wait-chip')).toHaveCount(0);
    // The snapshot still lists it, yet the offer to queue is back (queueOffer).
    await expect(
      row(page).getByRole('button', { name: /^Queue update for/ }),
    ).toBeVisible();
    expect(sent).toHaveLength(1);
  });

  test('a refused Cancel brings the chip and button back and says why (#6432)', async ({
    page,
  }) => {
    const state = await setup(page, limited(), makePR());
    seedQueued(state);
    await page.route('**/api/v1/queued-actions/*', (route: Route) =>
      route.request().method() === 'DELETE'
        ? route.fulfill({ status: 500 })
        : route.fallback(),
    );
    await page.goto('/pull-requests.html');

    await row(page)
      .getByRole('button', { name: /^Cancel queued update for/ })
      .click();

    await expect(
      row(page).getByRole('button', { name: /^Cancel queued update for/ }),
    ).toHaveText('Cancel');
    await expect(row(page).locator('.wait-chip')).toBeVisible();
    await expect(
      page.getByText(/Couldn't cancel the queued action/),
    ).toBeVisible();
  });

  test('an armed row cancels its queued action from the pop-up: pending, then gone, with focus kept inside the dialog (#6432)', async ({
    page,
  }) => {
    const state = await setup(
      page,
      limited(),
      makePR({
        autoMergeEnabled: true,
        autoMerge: {
          state: 'stopped',
          code: 'merge_refused',
          message: 'Auto-merge stopped: the forge refused the merge.',
        },
        allowedActions: [
          { action: 'merge' },
          { action: 'close' },
          { action: 'cancel_auto_merge' },
        ],
      }),
    );
    seedQueued(state);
    let release!: () => void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    await page.route('**/api/v1/queued-actions/*', async (route: Route) => {
      if (route.request().method() !== 'DELETE') return route.fallback();
      await gate;
      return route.fulfill({ status: 204 });
    });
    await page.goto('/pull-requests.html');
    await row(page).locator("button[id^='details-trigger-']").click();
    const dialog = page.getByRole('dialog');

    const cancel = dialog.getByRole('button', {
      name: /^Cancel queued update for/,
    });
    await cancel.focus();
    await cancel.click();
    const pending = dialog.getByRole('button', {
      name: /^Cancelling queued update for/,
    });
    await expect(pending).toHaveAttribute('aria-disabled', 'true');
    await expect(pending).toBeFocused();

    release();
    await expect(
      dialog.getByRole('button', { name: /queued update for/ }),
    ).toHaveCount(0);
    await expect(dialog).toBeVisible();
    // The Stopped chip never shared the wait slot with the queued one (#6482).
    await expect(row(page).locator('.merge-pill.stopped')).toHaveText(
      'Stopped',
    );
    // Where focus lands once its button is gone: inside the dialog.
    await expect
      .poll(() =>
        page.evaluate(
          () => !!document.activeElement?.closest('dialog, [role="dialog"]'),
        ),
      )
      .toBe(true);
  });

  test('has no axe-core violations queued, at desktop and 375px', async ({
    page,
  }) => {
    await setup(page, limited(), makePR());
    await page.goto('/pull-requests.html');
    await row(page)
      .getByRole('button', { name: /^Queue update for/ })
      .click();
    await expect(row(page).locator('.wait-chip')).toBeVisible();

    expect(
      (await new AxeBuilder({ page }).withTags(TAGS).analyze()).violations,
    ).toEqual([]);
    await page.setViewportSize({ width: 375, height: 800 });
    expect(
      (await new AxeBuilder({ page }).withTags(TAGS).analyze()).violations,
    ).toEqual([]);
    const overflow = await page.evaluate(
      () =>
        document.documentElement.scrollWidth -
        document.documentElement.clientWidth,
    );
    expect(overflow).toBeLessThanOrEqual(0);
  });
});
