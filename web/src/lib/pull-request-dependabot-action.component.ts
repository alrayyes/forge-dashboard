import { beforeEach } from 'vitest';
import { userEvent } from 'vitest/browser';
import {
  allowedActionsFixture,
  installAllowedActionsStandIn,
  outputFor,
} from '../../../tests/allowed-actions-stand-in';
import { waitOutConfirmGuard as waitOutGuard } from '../../../tests/confirm-guard-helper';
import { dashboardBody } from '../../../tests/dashboard-body-helper';
import table from '../../../tests/generated/forge-capabilities.json';
import {
  AxeBuilder,
  expect,
  Locator,
  onHarness,
  type Page,
  type Route,
  test,
} from './pipeline-run-output-harness';

// The Dependabot Rebase and Recreate buttons on the Bots and pull request
// views.
//
// Moved whole from tests/pull-request-dependabot-action.spec.ts (#5931): the
// pages only read what a stand-in server answers. The harness gives the test
// bodies the part of Playwright's API they were written in.

// As tests/fixtures.ts does for every page: the fields a mocked pull request
// leaves out come from the server's generated table.
beforeEach(() =>
  installAllowedActionsStandIn(allowedActionsFixture, outputFor),
);

const waitOutConfirmGuard = onHarness(waitOutGuard);

type Forge = keyof typeof table.forges;

// `forge-health-helper` imports Playwright, so the entry is built here.
const forgeHealth = (forge: Forge) => ({
  forge,
  reachable: true,
  repoCount: 1,
  capabilities: { ...table.forges[forge] },
});

// `actions-dialog-helper` imports Playwright too: the parts used here.
async function openActionsDialog(row: Locator) {
  await row.getByRole('button', { name: /^#\d+ / }).click();
  const dialog = row
    .page()
    .getByRole('dialog', { name: /^Pull request details/ });
  await expect(dialog).toBeVisible();
  return dialog;
}

const actionsFooter = (dialog: Locator) => dialog.locator('.details-footer');

// A press on a control that says it is disabled, which a plain click would
// wait on. Playwright's `click({ force: true })`.
async function forceClick(target: Locator) {
  const el = await target.one();
  el.scrollIntoView({ block: 'nearest' });
  await userEvent.click(el, { force: true } as never);
}

async function closeActionsDialog(dialog: Locator) {
  // The dialog can rebuild under the click, which drops that click, so ask
  // again until it is gone.
  await expect(async () => {
    if (dialog.all().length === 0) return;
    await forceClick(dialog.getByRole('button', { name: 'Close details' }));
    await expect(dialog).toBeHidden({ timeout: 1_000 });
  }).toPass();
}

const pageBody = new Locator(() => [document.body], 'body');

interface MockLabel {
  name: string;
  color: string;
}

interface MockPR {
  empty?: boolean;
  forge: string;
  repo: string;
  number: number;
  title: string;
  url: string;
  author: string;
  draft: boolean;
  ci: string;
  labels: MockLabel[];
  createdAt: string;
  updatedAt: string;
  mergeStatus: string;
  behind: boolean;
  editedByOthers?: boolean;
  allowedActions?: {
    action: string;
    primary?: boolean;
    blocked?: { code: string; message: string };
  }[];
}

function makePR(overrides: Partial<MockPR> = {}): MockPR {
  return {
    forge: 'github',
    repo: 'alrayyes/forge-dashboard',
    number: 42,
    title: 'Bump some-package from 1.0.0 to 1.0.1',
    url: 'https://example.com/42',
    author: 'dependabot',
    draft: false,
    ci: 'success',
    labels: [],
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
    mergeStatus: 'blocked',
    behind: false,
    ...overrides,
  };
}

function mockDashboard(page: Page, forge: Forge, pr?: MockPR) {
  return page.route('**/api/v1/dashboard*', (route: Route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify(
        dashboardBody({
          generatedAt: new Date().toISOString(),
          forges: [forgeHealth(forge)],
          pullRequests: pr ? [pr] : [],
          issues: [],
        }),
      ),
    }),
  );
}

// Dependabot Rebase/Recreate are in the row's details dialog (#527) — this
// opens it and returns the footer, same as a person clicking through.
async function openFooter(row: Locator) {
  return actionsFooter(await openActionsDialog(row));
}

// Closes the open dialog and opens it again, for the state a reopened dialog
// shows once a held request has resolved (#834).
async function reopenFooter(row: Locator) {
  await closeActionsDialog(
    row.page().getByRole('dialog', { name: /^Pull request details/ }),
  );
  return openFooter(row);
}

test.describe('pull request Dependabot rebase/recreate buttons', () => {
  test.beforeEach(async ({ page }) => {
    // As tests/server-fixture.ts starts a page: the filters left open and the
    // Related section open.
    await page.addInitScript(() => {
      localStorage.setItem('forge-board-filters-open', 'yes');
      document.documentElement.setAttribute('data-filters-open', '');
      localStorage.setItem('related-band-open', 'true');
    });
    // The live stream isn't part of these tests: it is refused, so it errors
    // and never opens. Each one is kept, for a test that calls its handler, and
    // takes EventSource's `onmessage`, which the stand-in above fills in.
    await page.addInitScript(() => {
      const w = window as unknown as { __streams: EventTarget[] };
      w.__streams = [];
      const onmessage = Object.getOwnPropertyDescriptor(
        window.EventSource.prototype,
        'onmessage',
      ) as PropertyDescriptor;
      class Refused extends EventTarget {
        readyState = 0;
        onerror: ((e: Event) => void) | null = null;
        constructor() {
          super();
          w.__streams.push(this);
          queueMicrotask(() => {
            const error = new Event('error');
            this.onerror?.(error);
            this.dispatchEvent(error);
          });
        }
        close() {}
      }
      Object.defineProperty(Refused.prototype, 'onmessage', onmessage);
      window.EventSource = Refused as unknown as typeof EventSource;
    });
    // Each test installs its dashboard mock, then loads the Bots page once:
    // bot pull requests live there, not on the main list (#1192).
  });

  test('a Dependabot-authored GitHub pull request shows both buttons', async ({
    page,
  }) => {
    await mockDashboard(page, 'github', makePR());
    await page.goto('/bots.html');

    const row = page.locator('#pr-rows .row').first();
    const footer = await openFooter(row);
    await expect(
      footer.getByRole('button', { name: 'Dependabot: Rebase' }),
    ).toBeVisible();
    await expect(
      footer.getByRole('button', { name: 'Dependabot: Recreate' }),
    ).toBeVisible();
  });

  test('the dependabot[bot] author form also shows both buttons', async ({
    page,
  }) => {
    await mockDashboard(page, 'github', makePR({ author: 'dependabot[bot]' }));
    await page.goto('/bots.html');

    const row = page.locator('#pr-rows .row').first();
    const footer = await openFooter(row);
    await expect(
      footer.getByRole('button', { name: 'Dependabot: Rebase' }),
    ).toBeVisible();
    await expect(
      footer.getByRole('button', { name: 'Dependabot: Recreate' }),
    ).toBeVisible();
  });

  test('a pull request not authored by Dependabot shows neither button', async ({
    page,
  }) => {
    await mockDashboard(page, 'github', makePR({ author: 'claude' }));
    // A human-authored pull request is listed on the main page; the Bots page
    // never renders it, so a count of 0 there would prove nothing.
    await page.goto('/pull-requests.html');

    const row = page.locator('#pr-rows .row').first();
    await expect(row).toBeVisible();
    const footer = await openFooter(row);
    await expect(
      footer.getByRole('button', { name: /Dependabot:/ }),
    ).toHaveCount(0);
  });

  test('a Dependabot-authored pull request on Forgejo shows no button — Dependabot only runs on GitHub', async ({
    page,
  }) => {
    await mockDashboard(
      page,
      'forgejo',
      makePR({ forge: 'forgejo', author: 'dependabot' }),
    );
    await page.goto('/bots.html');

    // The row renders (its kind comes from the author alone); open the menu the
    // buttons would be in before counting them.
    const row = page.locator('#pr-rows .row').first();
    await expect(row).toBeVisible();
    const footer = await openFooter(row);
    await expect(
      footer.getByRole('button', { name: /Dependabot:/ }),
    ).toHaveCount(0);
  });

  test('clicking Rebase posts the exact rebase action, with no confirm step', async ({
    page,
  }) => {
    await mockDashboard(page, 'github', makePR());
    let requestBody: unknown;
    await page.route('**/api/v1/pull-requests/bot-rebase', (route: Route) => {
      requestBody = route.request().postDataJSON();
      return route.fulfill({ status: 204 });
    });
    await page.goto('/bots.html');

    const row = page.locator('#pr-rows .row').first();
    const footer = await openFooter(row);
    await footer.getByRole('button', { name: 'Dependabot: Rebase' }).click();

    await expect
      .poll(() => requestBody)
      .toEqual({
        forge: 'github',
        fullName: 'alrayyes/forge-dashboard',
        number: 42,
        action: 'rebase',
      });
  });

  test('clicking Recreate posts the exact recreate action', async ({
    page,
  }) => {
    await mockDashboard(page, 'github', makePR());
    let requestBody: unknown;
    await page.route('**/api/v1/pull-requests/bot-rebase', (route: Route) => {
      requestBody = route.request().postDataJSON();
      return route.fulfill({ status: 204 });
    });
    await page.goto('/bots.html');

    const row = page.locator('#pr-rows .row').first();
    const footer = await openFooter(row);
    await footer.getByRole('button', { name: 'Dependabot: Recreate' }).click();
    // Recreate discards edits, so it asks first.
    await footer.getByRole('button', { name: 'Confirm recreate?' }).click();

    await expect.poll(() => requestBody).toMatchObject({ action: 'recreate' });
  });

  test('shows a queued status while requesting, which holds until the next refresh', async ({
    page,
  }) => {
    await mockDashboard(page, 'github', makePR());
    await page.route(
      '**/api/v1/pull-requests/bot-rebase',
      async (route: Route) => {
        await new Promise((resolve) => setTimeout(resolve, 200));
        return route.fulfill({ status: 204 });
      },
    );
    await page.goto('/bots.html');

    const row = page.locator('#pr-rows .row').first();
    const footer = await openFooter(row);
    await footer.getByRole('button', { name: 'Dependabot: Rebase' }).click();

    await expect(page.locator('#feedback-toasts')).toContainText(
      'alrayyes/forge-dashboard#42',
    );
    await expect(page.locator('#feedback-toasts')).toContainText(
      'Dependabot rebase requested.',
    );
    await expect(page.locator('#feedback-live')).toHaveAttribute(
      'aria-live',
      'polite',
    );
    await expect(row.locator('.wait-chip-label')).toHaveText(
      'Rebase requested',
    );
    await expect(page.locator('#status-banner')).toHaveCount(0);
  });

  // A queued command keeps its pending button until the server lists the
  // request, and the other command is not drawn meanwhile. Dependabot has no
  // command to withdraw a request, so nothing else is offered.
  test.describe('a queued command keeps its own pending button and hides the other', () => {
    // The request is held while the open-dialog assertions run, then
    // released; the dialog is closed and reopened to show the queued state
    // survives the request resolving (#834).
    async function holdRequest(page: Page) {
      let release: () => void = () => {};
      const held = new Promise<void>((resolve) => {
        release = resolve;
      });
      await page.route(
        '**/api/v1/pull-requests/bot-rebase',
        async (route: Route) => {
          await held;
          await route.fulfill({ status: 204 });
        },
      );
      return release;
    }

    const commands = /Dependabot: (Rebase|Recreate)/;

    for (const behind of [false, true]) {
      test(`a queued Recreate keeps its pending button and hides Rebase (${behind ? 'promoted inline' : 'in the dialog'})`, async ({
        page,
      }) => {
        await mockDashboard(page, 'github', makePR({ behind }));
        const release = await holdRequest(page);
        await page.goto('/bots.html');

        const row = page.locator('#pr-rows .row').first();
        const footer = await openFooter(row);
        await footer
          .getByRole('button', { name: 'Dependabot: Recreate' })
          .click();
        await footer.getByRole('button', { name: 'Confirm recreate?' }).click();

        await expect(
          footer.getByRole('button', { name: 'Recreate requested' }),
        ).toHaveAttribute('aria-disabled', 'true');
        await expect(
          footer.getByRole('button', { name: commands }),
        ).toHaveCount(0);
        await expect(row.getByRole('button', { name: commands })).toHaveCount(
          0,
        );
        await expect(footer).not.toContainText(
          'is pending on this pull request',
        );

        // Once the request resolves and the dialog is reopened, the pending
        // button is still there and the other command is still not drawn.
        release();
        const reopened = await reopenFooter(row);
        await expect(
          reopened.getByRole('button', { name: 'Recreate requested' }),
        ).toHaveAttribute('aria-disabled', 'true');
        await expect(
          reopened.getByRole('button', { name: commands }),
        ).toHaveCount(0);
      });
    }

    test('keyboard: Recreate, its confirm and the requested button hold the focus', async ({
      page,
    }) => {
      await mockDashboard(page, 'github', makePR());
      const release = await holdRequest(page);
      await page.goto('/bots.html');

      const row = page.locator('#pr-rows .row').first();
      const footer = await openFooter(row);
      await footer
        .getByRole('button', { name: 'Dependabot: Recreate' })
        .focus();
      await page.keyboard.press('Enter');
      await expect(
        footer.getByRole('button', { name: 'Confirm recreate?' }),
      ).toBeFocused();
      // An Enter straight after the confirm appears is ignored on purpose, so
      // wait the guard out and press once.
      const requested = footer.getByRole('button', {
        name: 'Recreate requested',
      });
      await waitOutConfirmGuard(page);
      await page.keyboard.press('Enter');
      await expect(requested).toBeVisible();
      await expect(requested).toBeFocused();
      release();
      await expect(requested).toBeFocused();
    });

    test('a queued Rebase reads Rebase requested and Recreate is not drawn', async ({
      page,
    }) => {
      await mockDashboard(page, 'github', makePR());
      const release = await holdRequest(page);
      await page.goto('/bots.html');

      const row = page.locator('#pr-rows .row').first();
      const footer = await openFooter(row);
      await footer.getByRole('button', { name: 'Dependabot: Rebase' }).click();

      await expect(
        footer.getByRole('button', { name: 'Rebase requested' }),
      ).toHaveAttribute('aria-disabled', 'true');
      await expect(footer.getByRole('button', { name: commands })).toHaveCount(
        0,
      );
      await expect(footer).not.toContainText('is pending on this pull request');

      release();
      const reopened = await reopenFooter(row);
      await expect(
        reopened.getByRole('button', { name: 'Rebase requested' }),
      ).toHaveAttribute('aria-disabled', 'true');
      await expect(
        reopened.getByRole('button', { name: commands }),
      ).toHaveCount(0);
    });

    test('a command another tab already sent reads as requested, not as a failure', async ({
      page,
    }) => {
      await mockDashboard(page, 'github', makePR());
      await page.route('**/api/v1/pull-requests/bot-rebase', (route) =>
        route.fulfill({
          status: 409,
          contentType: 'application/json',
          body: JSON.stringify({
            error: 'A Dependabot rebase is already requested.',
            code: 'already_requested',
            message: 'A Dependabot rebase is already requested.',
          }),
        }),
      );
      await page.goto('/bots.html');
      const row = page.locator('#pr-rows .row').first();
      const footer = await openFooter(row);

      await footer.getByRole('button', { name: 'Dependabot: Rebase' }).click();

      await expect(page.locator('#feedback-toasts')).toContainText(
        /rebase requested/i,
      );
      await expect(
        footer.getByRole('button', { name: 'Rebase requested' }),
      ).toHaveAttribute('aria-disabled', 'true');
      await expect(page.locator('#feedback-toasts')).not.toContainText(
        'already requested',
      );
    });

    test('the other command being pending is a refusal, not a false "recreate requested"', async ({
      page,
    }) => {
      const message =
        "A Dependabot rebase is already pending on this pull request, so this command can't go out until it finishes.";
      await mockDashboard(page, 'github', makePR());
      await page.route('**/api/v1/pull-requests/bot-rebase', (route) =>
        route.fulfill({
          status: 409,
          contentType: 'application/json',
          body: JSON.stringify({
            error: message,
            code: 'not_mergeable',
            message,
          }),
        }),
      );
      await page.goto('/bots.html');
      const row = page.locator('#pr-rows .row').first();
      const footer = await openFooter(row);

      await footer
        .getByRole('button', { name: 'Dependabot: Recreate' })
        .click();
      await footer.getByRole('button', { name: 'Confirm recreate?' }).click();

      await expect(pageBody).toContainText('rebase is already pending');
      await expect(page.locator('#feedback-toasts')).not.toContainText(
        /recreate requested/i,
      );
    });

    test('once the bot has acted, both commands come back', async ({
      page,
    }) => {
      let current = makePR({ behind: true });
      await page.route('**/api/v1/dashboard*', (route: Route) =>
        route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify(
            dashboardBody({
              generatedAt: new Date().toISOString(),
              forges: [forgeHealth('github')],
              pullRequests: [current],
              issues: [],
            }),
          ),
        }),
      );
      await page.route('**/api/v1/pull-requests/bot-rebase', (route: Route) =>
        route.fulfill({ status: 204 }),
      );
      await page.goto('/bots.html');

      const row = page.locator('#pr-rows .row').first();
      const footer = await openFooter(row);
      await footer
        .getByRole('button', { name: 'Dependabot: Recreate' })
        .click();
      await footer.getByRole('button', { name: 'Confirm recreate?' }).click();
      for (const scope of [footer, row]) {
        await expect(
          scope.getByRole('button', { name: 'Dependabot: Rebase' }),
        ).toHaveCount(0);
      }
      // The server has the request once it answers (the toast says so). A
      // snapshot without a botRequest then means the bot is done with it.
      await expect(page.locator('#feedback-toasts')).toContainText(
        'requested.',
      );

      // The bot rebuilt it: no longer behind, CI already running, and the
      // server dropped the request.
      current = { ...current, behind: false, ci: 'pending' };
      await page.evaluate(
        (data) => {
          const w = window as unknown as { __streams: EventSource[] };
          for (const stream of w.__streams)
            stream.onmessage?.(new MessageEvent('message', { data }));
        },
        JSON.stringify(
          dashboardBody({
            generatedAt: new Date().toISOString(),
            forges: [forgeHealth('github')],
            pullRequests: [current],
            issues: [],
          }),
        ),
      );

      // The open dialog follows its pull request: the footer redraws.
      await expect(
        footer.getByRole('button', { name: 'Dependabot: Rebase' }),
      ).toBeVisible();
      await expect(
        footer.getByRole('button', { name: 'Dependabot: Recreate' }),
      ).toBeVisible();
    });
  });

  // Mirrors pull-request-update-branch.spec.ts's own cross-action
  // forge-wide permission test: forgePermissionDenied is keyed by forge,
  // not by action, since a token's write access isn't specific to one
  // action any more than it's specific to one PR — a 403 from Rebase has
  // to proactively lock Recreate too, for the reason stated there.
  test('a permission failure on Rebase locks Rebase only, and Recreate stays usable (#918)', async ({
    page,
  }) => {
    await mockDashboard(page, 'github', makePR());
    await page.route('**/api/v1/pull-requests/bot-rebase', (route: Route) => {
      const body = route.request().postDataJSON() as { action: string };
      if (body.action === 'rebase') {
        return route.fulfill({
          status: 403,
          contentType: 'application/json',
          body: JSON.stringify({
            error: 'Forbidden',
            code: 'permission',
            message:
              'Missing permission — reconnect the account or check the App permissions in Settings.',
          }),
        });
      }
      return route.fulfill({ status: 204 });
    });
    await page.goto('/bots.html');

    const row = page.locator('#pr-rows .row').first();
    const footer = await openFooter(row);
    await footer.getByRole('button', { name: 'Dependabot: Rebase' }).click();

    await expect(
      footer.getByRole('button', { name: 'Dependabot: Rebase' }),
    ).toHaveAttribute('aria-disabled', 'true');
    // A refusal is about that action on that pull request, not every action
    // on the forge: the token may lack one permission and have the rest.
    const recreateButton = footer.getByRole('button', {
      name: 'Dependabot: Recreate',
    });
    await expect(recreateButton).not.toHaveAttribute('aria-disabled', 'true');
    await expect(row).toContainText(/permission/i);
  });

  // A Dependabot PR that's actually out of date is the one case #527's
  // "reached rarely enough to collapse" reasoning didn't cover: the
  // person who needs Rebase right then had no visible way to find it.
  // Promoted inline the same way updateBranchActionCell already is for
  // every non-bot pull request — Recreate stays in the dialog
  // regardless, since being behind doesn't call for it.
  test.describe('promoted onto the row when out of date', () => {
    // Mirrors updateBranchActionCell's own empty-pull-request exception
    // (#543) — nothing left to merge means asking the bot to rebase
    // wouldn't change anything, so Rebase stays exactly where it was
    // rather than being promoted onto a row with nothing to gain from it.
    test('an empty, behind Dependabot pull request keeps both buttons in the dialog, off the row', async ({
      page,
    }) => {
      await mockDashboard(
        page,
        'github',
        makePR({ behind: true, empty: true }),
      );
      await page.goto('/bots.html');

      const row = page.locator('#pr-rows .row').first();
      await expect(row).toBeVisible();
      await expect(
        row.getByRole('button', { name: 'Dependabot: Rebase' }),
      ).toHaveCount(0);

      const footer = await openFooter(row);
      await expect(
        footer.getByRole('button', { name: 'Dependabot: Rebase' }),
      ).toBeVisible();
    });
  });

  test('a locked button is reachable by keyboard and has no axe-core violations', async ({
    page,
  }) => {
    await mockDashboard(page, 'github', makePR());
    await page.route('**/api/v1/pull-requests/bot-rebase', (route: Route) =>
      route.fulfill({
        status: 429,
        contentType: 'application/json',
        body: JSON.stringify({
          error: 'github: rate limit exceeded',
          code: 'rate_limited',
          message:
            "The forge's API rate limit is reached. Try again once it resets.",
        }),
      }),
    );
    await page.goto('/bots.html');

    const row = page.locator('#pr-rows .row').first();
    const footer = await openFooter(row);
    await footer.getByRole('button', { name: 'Dependabot: Rebase' }).click();
    await expect(
      footer.getByRole('button', { name: 'Dependabot: Rebase' }),
    ).toHaveAttribute('aria-disabled', 'true');

    await page.keyboard.press('Tab');
    const results = await new AxeBuilder({ page })
      .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
      .analyze();
    expect(results.violations).toEqual([]);
  });

  test('a GitHub App with no personal token locks both buttons and describes them with the reason, and clicking sends nothing (#666)', async ({
    page,
  }) => {
    const reason =
      'Dependabot ignores commands from GitHub Apps. Connect your GitHub account on the Account page to send them as you.';
    // The server sends the block on the actions themselves (#5241).
    const blocked = { code: 'dependabot_unavailable', message: reason };
    await page.route('**/api/v1/dashboard*', (route: Route) =>
      route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify(
          dashboardBody({
            generatedAt: new Date().toISOString(),
            forges: [forgeHealth('github')],
            pullRequests: [
              makePR({
                behind: true,
                allowedActions: [
                  { action: 'bot_rebase', blocked },
                  { action: 'bot_recreate', blocked },
                  { action: 'close' },
                ],
              }),
            ],
            issues: [],
          }),
        ),
      }),
    );
    let posted = false;
    await page.route('**/api/v1/pull-requests/bot-rebase', (route: Route) => {
      posted = true;
      return route.fulfill({ status: 204 });
    });
    await page.goto('/bots.html');

    const row = page.locator('#pr-rows .row').first();
    const rebase = row.getByRole('button', {
      name: 'Dependabot: Rebase',
      exact: true,
    });
    await expect(rebase).toHaveAttribute('aria-disabled', 'true');
    await expect(rebase).toHaveAccessibleDescription(reason);
    await forceClick(rebase);

    const footer = await openFooter(row);
    const recreate = footer.getByRole('button', {
      name: 'Dependabot: Recreate',
    });
    await expect(recreate).toHaveAttribute('aria-disabled', 'true');
    await expect(recreate).toHaveAccessibleDescription(reason);
    await forceClick(recreate);

    expect(posted).toBe(false);
  });

  // Dependabot answers "can't rebase it" on a branch someone else committed to,
  // so the server offers Update branch there instead (#4023).
  test('a behind Dependabot pull request with foreign commits offers Update branch, not Rebase', async ({
    page,
  }) => {
    await mockDashboard(
      page,
      'github',
      makePR({
        behind: true,
        editedByOthers: true,
        allowedActions: [
          { action: 'update_branch', primary: true },
          { action: 'bot_recreate' },
        ],
      }),
    );
    await page.goto('/bots.html');

    const row = page.locator('#pr-rows .row').first();
    const footer = await openFooter(row);
    await expect(
      row.locator('.row-action-bar').getByRole('button', {
        name: 'Update branch',
      }),
    ).toBeVisible();
    await expect(
      footer.getByRole('button', { name: 'Update branch' }),
    ).toBeVisible();
    await expect(
      footer.getByRole('button', { name: 'Dependabot: Recreate' }),
    ).toBeVisible();
    await expect(
      footer.getByRole('button', { name: 'Dependabot: Rebase' }),
    ).toHaveCount(0);
  });
});
