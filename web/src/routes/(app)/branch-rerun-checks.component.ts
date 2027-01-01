import {
  AxeBuilder,
  expect,
  onHarness,
  type Page,
  type Route,
  test,
} from '#lib/page/pipeline-run-output-harness.js';
import { actionError } from '../../../../tests/action-error-helper';
import {
  allowedActionsFixture,
  installAllowedActionsStandIn,
  outputFor,
} from '../../../../tests/allowed-actions-stand-in';
import { factsOf } from '../../../../tests/check-facts';
import type { CheckRow } from '../../../../tests/checks-feed-helper';
import * as checksFeed from '../../../../tests/checks-feed-helper';
import { PIPELINE } from '../../../../tests/ci-pill-name-helper';
import * as stream from '../../../../tests/fake-stream-helper';
import capabilities from '../../../../tests/generated/forge-capabilities.json';
import * as everyCheck from '../../../../tests/show-every-check';

// The Main branches pipeline dialog offers "Rerun failed checks" on a failed
// branch, as the pull request dialog does. Moved whole from
// tests/branch-rerun-checks.spec.ts (#5931): the page only reads what a
// stand-in server answers. The harness gives the test bodies the part of
// Playwright's API they were written in.

const serveChecks = onHarness(checksFeed.serveChecks);
const pushChecks = onHarness(checksFeed.pushChecks);
const installFakeStream = onHarness(stream.installFakeStream);
const pushStream = onHarness(stream.pushStream);
const showEveryCheck = onHarness(everyCheck.showEveryCheck);

// `forge-health-helper` imports Playwright, so the entry is built here, the way
// that helper builds it for GitHub and Forgejo.
function forgeHealth(
  forge: 'github' | 'forgejo',
  over: Record<string, unknown> = {},
) {
  const { restBudget, ...rest } = over;
  return {
    forge,
    reachable: true,
    repoCount: 1,
    capabilities: { ...capabilities.forges[forge] },
    ...rest,
    ...(restBudget
      ? {
          rateLimits: [
            {
              name: 'rest',
              ...(restBudget as object),
              ...(forge === 'github'
                ? {
                    helpUrl:
                      'https://docs.github.com/en/rest/using-the-rest-api/rate-limits-for-the-rest-api',
                  }
                : {}),
            },
          ],
        }
      : {}),
  };
}

// What tests/fixtures.ts and tests/server-fixture.ts set up for every page: the
// stand-in for the server's `allowedActions`, the Related section open and the
// filters left open.
test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => {
    installAllowedActionsStandIn(allowedActionsFixture, outputFor);
    localStorage.setItem('related-band-open', 'true');
    localStorage.setItem('forge-board-filters-open', 'yes');
  });
});

function branch(status: 'failed' | 'passed', running = 0) {
  const failed = status === 'failed';
  return {
    forge: 'github',
    fullName: 'acme/auth-service',
    url: 'https://example.com/acme/auth-service',
    branch: 'main',
    status,
    commit: {
      sha: 'd98f3c2',
      subject: 'fix: change',
      author: 'sre-dev',
      committedAt: new Date(Date.now() - 1800_000).toISOString(),
    },
    failingJobs: failed ? ['test'] : [],
    finishedAt: null,
    durationSeconds: null,
    runUrl: 'https://example.com/acme/auth-service/actions/runs/1',
    checks: { passed: 1, running, waiting: 0, failed: failed ? 1 : 0 },
    staleSince: null,
  };
}

type PanelState = {
  checks: unknown[];
  running?: number;
  forges?: unknown[];
  row?: Record<string, unknown>;
  checksGate?: Promise<void>;
};

// The page body the branches read answers with, from the state as it stands.
function snapshot(status: 'failed' | 'passed', state: PanelState) {
  return {
    generatedAt: new Date().toISOString(),
    counts: {
      failed: status === 'failed' ? 1 : 0,
      passed: status === 'passed' ? 1 : 0,
      running: 0,
      cancelled: 0,
      awaitingApproval: 0,
      none: 0,
      total: 1,
    },
    forges: state.forges ?? [forgeHealth('github')],
    branches: [{ ...branch(status, state.running ?? 0), ...state.row }],
  };
}

const opened = new WeakMap<
  Page,
  { status: 'failed' | 'passed'; state: PanelState }
>();

// Sends the page a stream message with the state as it now stands, where the
// page used to wait out a poll.
async function poll(page: Page) {
  const panel = opened.get(page);
  if (!panel) throw new Error('open the panel first');
  await pushStream(page, {
    mainBranches: snapshot(panel.status, panel.state),
  });
}

async function openPanel(
  page: Page,
  status: 'failed' | 'passed',
  state: PanelState = {
    checks: [
      {
        name: 'test',
        ...factsOf(status === 'failed' ? 'failure' : 'success'),
        url: 'https://example.com/r/2',
      },
    ],
  },
) {
  await showEveryCheck(page);
  await installFakeStream(page);
  opened.set(page, { status, state });
  await page.route('**/api/v1/main-branches', (route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify(snapshot(status, state)),
    }),
  );
  await serveChecks(page, async () => {
    await state.checksGate;
    return state.checks;
  });
  await page.goto('/');
  // The pill's name changes when the checks are warmed, so a click that goes
  // by name can lose it on the way. Press the element that was found.
  await page
    .locator('.ci-slot')
    .getByRole('button', PIPELINE)
    .evaluate((el) => {
      el.focus();
      el.click();
    });
  const dialog = page.getByRole('dialog', { name: /pipeline/i });
  await expect(dialog.getByRole('listitem')).toHaveCount(state.checks.length);
  // Mounted empty so it can be announced, and must not show until it speaks.
  await expect(page.locator('[data-testid="rerun-redraw-note"]')).toBeHidden();
  return dialog;
}

test.describe('main branches rerun failed checks', () => {
  test('a poll that redraws the control mid-request still shows the in-flight state, then the refusal', async ({
    page,
  }) => {
    await page.clock.install();
    let release: () => void = () => {};
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    await page.route('**/api/v1/main-branches/rerun-checks', async (route) => {
      await gate;
      await route.fulfill({
        status: 409,
        contentType: 'application/json',
        body: JSON.stringify({
          code: 'not_mergeable',
          message: 'no failed job to rerun on this branch',
          error: 'no failed job to rerun on this branch',
        }),
      });
    });
    const state = {
      running: 1,
      checks: [
        {
          name: 'build',
          status: 'in_progress',
          url: 'https://example.com/r/1',
        },
        {
          name: 'test',
          status: 'completed',
          conclusion: 'failure',
          url: 'https://example.com/r/2',
        },
      ],
    };
    const dialog = await openPanel(page, 'failed', state);

    await dialog.getByRole('button', { name: 'Rerun failed checks' }).click();
    await expect(dialog.getByRole('status')).toContainText('Queuing the rerun');

    // The page's poll finds a check moved, so the dialog draws the control
    // again while the request is still out.
    state.running = 0;
    state.checks = [
      {
        name: 'build',
        status: 'completed',
        conclusion: 'success',
        url: 'https://example.com/r/1',
      },
      {
        name: 'test',
        status: 'completed',
        conclusion: 'failure',
        url: 'https://example.com/r/2',
      },
    ];
    await poll(page);
    await pushChecks(
      page,
      { kind: 'main_branch', forge: 'github', fullName: 'acme/auth-service' },
      state.checks as CheckRow[],
    );
    await expect(
      dialog.getByRole('listitem').filter({ hasText: 'build' }),
    ).toContainText('Passed');
    await expect(dialog.getByRole('status')).toContainText('Queuing the rerun');
    await expect(
      dialog.getByRole('button', { name: 'Rerun failed checks' }),
    ).toHaveAttribute('aria-disabled', 'true');

    release();

    await expect(dialog.getByRole('alert')).toContainText(
      'no failed job to rerun on this branch',
    );
    await expect(dialog.getByRole('status')).toHaveText('');
  });

  test('a failed branch offers the button, which posts for that repository and holds a queued state', async ({
    page,
  }) => {
    let posted: unknown = null;
    await page.route('**/api/v1/main-branches/rerun-checks', async (route) => {
      posted = route.request().postDataJSON();
      await route.fulfill({ status: 204 });
    });
    const dialog = await openPanel(page, 'failed');

    await dialog.getByRole('button', { name: 'Rerun failed checks' }).click();

    await expect(dialog.getByRole('status')).toContainText(
      'The rerun is queued. This list reads the new attempt shortly and follows it.',
    );
    expect(posted).toEqual({ forge: 'github', fullName: 'acme/auth-service' });
    await expect(
      dialog.getByRole('button', { name: 'Rerun queued' }),
    ).toBeDisabled();
    const results = await new AxeBuilder({ page })
      .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
      .analyze();
    expect(results.violations).toEqual([]);
  });

  test('the hold ends on its own when the ten minutes pass with no poll to redraw the dialog', async ({
    page,
  }) => {
    await page.clock.install();
    await page.route('**/api/v1/main-branches/rerun-checks', (route) =>
      route.fulfill({ status: 204 }),
    );
    const dialog = await openPanel(page, 'failed');
    await dialog.getByRole('button', { name: 'Rerun failed checks' }).click();
    await expect(
      dialog.getByRole('button', { name: 'Rerun queued' }),
    ).toHaveAttribute('aria-disabled', 'true');

    // From here every poll hangs, so only the hold's own timer can redraw.
    await page.route('**/api/v1/main-branches', () => {});
    await page.clock.fastForward(10 * 60 * 1000 + 5_000);

    await expect(
      dialog.getByRole('button', { name: 'Rerun failed checks' }),
    ).not.toHaveAttribute('aria-disabled', 'true');
    await expect(dialog.getByRole('status')).toHaveText('');
  });

  test('a refused rerun shows the forge reason and leaves the button for another try', async ({
    page,
  }) => {
    await page.route('**/api/v1/main-branches/rerun-checks', (route) =>
      route.fulfill({
        status: 409,
        contentType: 'application/json',
        body: JSON.stringify({
          code: 'not_mergeable',
          message: 'no failed job to rerun on this branch',
          error: 'no failed job to rerun on this branch',
        }),
      }),
    );
    const dialog = await openPanel(page, 'failed');

    await dialog.getByRole('button', { name: 'Rerun failed checks' }).click();

    await expect(dialog.getByRole('alert')).toContainText(
      'no failed job to rerun on this branch',
    );
    await expect(
      dialog.getByRole('button', { name: 'Rerun failed checks' }),
    ).toBeEnabled();
    const results = await new AxeBuilder({ page })
      .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
      .analyze();
    expect(results.violations).toEqual([]);
  });

  test('a queued rerun clears the moment a poll shows a newer commit, before the checks reload', async ({
    page,
  }) => {
    await page.clock.install();
    await page.route('**/api/v1/main-branches/rerun-checks', (route) =>
      route.fulfill({ status: 204 }),
    );
    const state: {
      checks: unknown[];
      row?: Record<string, unknown>;
      checksGate?: Promise<void>;
    } = {
      checks: [
        {
          name: 'test',
          status: 'completed',
          conclusion: 'failure',
          url: 'https://example.com/r/2',
        },
      ],
    };
    const dialog = await openPanel(page, 'failed', state);
    await dialog.getByRole('button', { name: 'Rerun failed checks' }).click();
    await expect(
      dialog.getByRole('button', { name: 'Rerun queued' }),
    ).toBeVisible();

    // The branch moves to a new commit and its checks are slow to load.
    let release: () => void = () => {};
    state.checksGate = new Promise<void>((resolve) => {
      release = resolve;
    });
    state.row = {
      commit: { ...branch('failed').commit, sha: 'a1b2c3d' },
      runUrl: 'https://example.com/acme/auth-service/actions/runs/2',
    };
    await poll(page);

    await expect(
      dialog.getByRole('button', { name: 'Rerun failed checks' }),
    ).not.toHaveAttribute('aria-disabled', 'true');
    await expect(dialog.getByRole('status')).toHaveText('');
    release();
  });

  test('a passing branch has no button', async ({ page }) => {
    const dialog = await openPanel(page, 'passed');

    await expect(dialog.getByRole('button', { name: /rerun/i })).toHaveCount(0);
  });

  const failedCheck = [
    {
      name: 'test',
      status: 'completed',
      conclusion: 'failure',
      url: 'https://example.com/r/2',
    },
  ];

  test('an unreachable forge gets no Rerun button, only the reason', async ({
    page,
  }) => {
    const dialog = await openPanel(page, 'failed', {
      checks: failedCheck,
      forges: [forgeHealth('github', { reachable: false })],
    });

    await expect(dialog.getByRole('button', { name: /rerun/i })).toHaveCount(0);
    await expect(dialog.getByRole('status')).toHaveText(
      "This forge can't be reached right now.",
    );
    const results = await new AxeBuilder({ page })
      .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
      .analyze();
    expect(results.violations).toEqual([]);
  });

  test('a Forgejo with no rerun route answers the click with its reason and takes the button away', async ({
    page,
  }) => {
    const reason =
      'This Forgejo is older than version 17 and has no way to rerun checks. Rerun them on the forge.';
    // A branch row has no allowed actions to carry the block, so the refusal
    // is where its code arrives (#5241).
    await page.route('**/api/v1/main-branches/rerun-checks', (route) =>
      route.fulfill({
        status: 409,
        contentType: 'application/json',
        body: JSON.stringify({
          code: 'rerun_unsupported',
          message: reason,
          error: reason,
        }),
      }),
    );
    const dialog = await openPanel(page, 'failed', {
      checks: failedCheck,
      row: { forge: 'forgejo' },
      forges: [forgeHealth('forgejo')],
    });

    await dialog.getByRole('button', { name: 'Rerun failed checks' }).click();

    await expect(dialog.getByRole('alert')).toContainText(reason);
    await expect(dialog.getByRole('button', { name: /rerun/i })).toHaveCount(0);
    const results = await new AxeBuilder({ page })
      .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
      .analyze();
    expect(results.violations).toEqual([]);
  });

  test('a forge out of REST budget gets no Rerun button and says when it resumes', async ({
    page,
  }) => {
    const resetsAt = new Date(Date.now() + 20 * 60_000).toISOString();
    const dialog = await openPanel(page, 'failed', {
      checks: failedCheck,
      forges: [
        forgeHealth('github', {
          restBudget: {
            limit: 5000,
            remaining: 0,
            resetsAt,
          },
        }),
      ],
    });

    await expect(dialog.getByRole('button', { name: /rerun/i })).toHaveCount(0);
    await expect(dialog.getByRole('status')).toContainText(
      /^GitHub API rate limit reached\. Actions resume at .+ \(in \d+ min\)\.$/,
    );
  });

  test('the button comes back when a poll shows the forge reachable again', async ({
    page,
  }) => {
    const forges: unknown[] = [forgeHealth('github', { reachable: false })];
    await page.clock.install();
    const dialog = await openPanel(page, 'failed', {
      checks: failedCheck,
      forges,
    });
    await expect(dialog.getByRole('button', { name: /rerun/i })).toHaveCount(0);

    forges[0] = forgeHealth('github');

    // Step the clock until the page's own poll has run, whatever its interval.
    await poll(page);

    await expect(
      dialog.getByRole('button', { name: 'Rerun failed checks' }),
    ).toBeVisible();
  });

  test('the button comes back when the rate limit resets between polls', async ({
    page,
  }) => {
    await page.clock.install();
    // The feed can post a watch left over from the test before, ahead of any
    // route here. Post one on purpose, so a missing answer fails every run.
    await fetch('/api/v1/dashboard/stream/watch', { method: 'POST' });
    const resetsAt = new Date(Date.now() + 5 * 60_000).toISOString();
    const dialog = await openPanel(page, 'failed', {
      checks: failedCheck,
      forges: [
        forgeHealth('github', {
          restBudget: {
            limit: 5000,
            remaining: 0,
            resetsAt,
          },
        }),
      ],
    });
    await expect(dialog.getByRole('button', { name: /rerun/i })).toHaveCount(0);

    // No poll answers from here, so only the reset itself can bring it back.
    await page.route('**/api/v1/main-branches', () => {});
    await page.clock.runFor(5 * 60_000 + 1_000);

    await expect(
      dialog.getByRole('button', { name: 'Rerun failed checks' }),
    ).toBeVisible();
    await expect(dialog.getByRole('status')).toHaveText('');
  });

  test('a lock keeps the queued status and hides an earlier failure', async ({
    page,
  }) => {
    const forges: unknown[] = [forgeHealth('github')];
    await page.route('**/api/v1/main-branches/rerun-checks', (route) =>
      route.fulfill({ status: 204 }),
    );
    await page.clock.install();
    const dialog = await openPanel(page, 'failed', {
      checks: failedCheck,
      forges,
    });
    await dialog.getByRole('button', { name: 'Rerun failed checks' }).click();
    await expect(dialog.getByRole('status')).toContainText(
      'The rerun is queued. This list reads the new attempt shortly and follows it.',
    );

    forges[0] = forgeHealth('github', { reachable: false });
    await poll(page);

    await expect(dialog.getByRole('button', { name: /rerun/i })).toHaveCount(0);
    await expect(dialog.getByRole('status')).toContainText(
      'The rerun is queued. This list reads the new attempt shortly and follows it.',
    );
    await expect(dialog.getByRole('status')).toContainText(
      "This forge can't be reached right now.",
    );
  });

  test('a second host of the same forge kind that is healthy keeps the button', async ({
    page,
  }) => {
    const dialog = await openPanel(page, 'failed', {
      checks: failedCheck,
      forges: [
        forgeHealth('github', { reachable: false }),
        forgeHealth('github', { repoCount: 2 }),
      ],
    });

    await expect(
      dialog.getByRole('button', { name: 'Rerun failed checks' }),
    ).toBeVisible();
  });

  const spentUntil = (minutes: number) => ({
    limit: 5000,
    remaining: 0,
    resetsAt: new Date(Date.now() + minutes * 60_000).toISOString(),
  });

  for (const [name, forges] of [
    [
      'the later reset comes first',
      () => [
        forgeHealth('github', { restBudget: spentUntil(10) }),
        forgeHealth('github', { restBudget: spentUntil(5) }),
      ],
    ],
    [
      'the first host is unreachable',
      () => [
        forgeHealth('github', { reachable: false }),
        forgeHealth('github', { restBudget: spentUntil(5) }),
      ],
    ],
  ] as const) {
    test(`with several locked hosts the button returns at the earliest reset (${name})`, async ({
      page,
    }) => {
      await page.clock.install();
      const dialog = await openPanel(page, 'failed', {
        checks: failedCheck,
        forges: forges(),
      });
      await expect(dialog.getByRole('button', { name: /rerun/i })).toHaveCount(
        0,
      );

      await page.route('**/api/v1/main-branches', () => {});
      await page.clock.runFor(5 * 60_000 + 1_000);

      await expect(
        dialog.getByRole('button', { name: 'Rerun failed checks' }),
      ).toBeVisible();
    });
  }

  const refuse = (route: Route) =>
    route.fulfill({
      status: 409,
      contentType: 'application/json',
      body: JSON.stringify({
        code: 'not_mergeable',
        message: 'no failed job to rerun on this branch',
        error: 'no failed job to rerun on this branch',
      }),
    });

  // A forge answering 503 is the outage itself: the line says nothing once the
  // forge is known to be down, and nothing true once it is back.
  const unavailable = (route: Route) =>
    route.fulfill({
      status: 503,
      contentType: 'application/json',
      body: JSON.stringify({ message: 'The forge is down.' }),
    });

  test('an earlier outage failure does not come back after a lock lifts', async ({
    page,
  }) => {
    const forges: unknown[] = [forgeHealth('github')];
    await page.route('**/api/v1/main-branches/rerun-checks', unavailable);
    await page.clock.install();
    const dialog = await openPanel(page, 'failed', {
      checks: failedCheck,
      forges,
    });
    await dialog.getByRole('button', { name: 'Rerun failed checks' }).click();
    await expect(dialog.getByRole('alert')).toContainText('forge is down');

    forges[0] = forgeHealth('github', { reachable: false });
    await poll(page);
    await expect(dialog.getByRole('button', { name: /rerun/i })).toHaveCount(0);

    forges[0] = forgeHealth('github');
    await poll(page);
    await expect(
      dialog.getByRole('button', { name: 'Rerun failed checks' }),
    ).toBeVisible();
    await expect(dialog.getByRole('alert')).toHaveCount(0);
  });

  test('a permission refusal is still shown after an outage passes', async ({
    page,
  }) => {
    const forges: unknown[] = [forgeHealth('github')];
    await page.route('**/api/v1/main-branches/rerun-checks', (route) =>
      route.fulfill({
        status: 403,
        contentType: 'application/json',
        body: JSON.stringify(
          actionError({
            code: 'permission',
            message: 'The token cannot rerun workflows.',
          }),
        ),
      }),
    );
    await page.clock.install();
    const dialog = await openPanel(page, 'failed', {
      checks: failedCheck,
      forges,
    });
    await dialog.getByRole('button', { name: 'Rerun failed checks' }).click();
    await expect(dialog.getByRole('alert')).toContainText('cannot rerun');

    forges[0] = forgeHealth('github', { reachable: false });
    await poll(page);
    await expect(dialog.getByRole('button', { name: /rerun/i })).toHaveCount(0);

    forges[0] = forgeHealth('github');
    await poll(page);
    await expect(
      dialog.getByRole('button', { name: 'Rerun failed checks' }),
    ).toBeVisible();
    await expect(dialog.getByRole('alert')).toContainText('cannot rerun');
  });

  test('a poll leaves the failure box, and the focus on its Copy button, alone', async ({
    page,
  }) => {
    await page.route('**/api/v1/main-branches/rerun-checks', refuse);
    await page.clock.install();
    const dialog = await openPanel(page, 'failed', { checks: failedCheck });
    await dialog.getByRole('button', { name: 'Rerun failed checks' }).click();
    const copy = dialog.getByRole('button', {
      name: 'Copy error',
      exact: true,
    });
    await copy.focus();
    await copy.evaluate((el) => el.setAttribute('data-mark', 'same'));

    await poll(page);

    await expect(copy).toBeFocused();
    await expect(copy).toHaveAttribute('data-mark', 'same');
  });

  test('keyboard focus stays in the dialog when a poll takes the button away', async ({
    page,
  }) => {
    const forges: unknown[] = [forgeHealth('github')];
    await page.clock.install();
    const dialog = await openPanel(page, 'failed', {
      checks: failedCheck,
      forges,
    });
    await dialog.getByRole('button', { name: 'Rerun failed checks' }).focus();

    forges[0] = forgeHealth('github', { reachable: false });
    await poll(page);

    await expect(dialog.getByRole('button', { name: /rerun/i })).toHaveCount(0);
    await expect(
      page.evaluate(
        () =>
          document.activeElement?.closest('dialog, [role="dialog"]') != null,
      ),
    ).resolves.toBe(true);
  });

  test('keyboard focus stays in the dialog when a lock removes the Copy button', async ({
    page,
  }) => {
    const forges: unknown[] = [forgeHealth('github')];
    await page.route('**/api/v1/main-branches/rerun-checks', unavailable);
    await page.clock.install();
    const dialog = await openPanel(page, 'failed', {
      checks: failedCheck,
      forges,
    });
    await dialog.getByRole('button', { name: 'Rerun failed checks' }).click();
    const copy = dialog.getByRole('button', {
      name: 'Copy error',
      exact: true,
    });
    await copy.focus();

    forges[0] = forgeHealth('github', { reachable: false });
    await poll(page);

    await expect(copy).toHaveCount(0);
    await expect(
      page.evaluate(
        () =>
          document.activeElement?.closest('dialog, [role="dialog"]') != null,
      ),
    ).resolves.toBe(true);
    await page.evaluate(() => (document.activeElement as HTMLElement).blur());
    await expect(dialog.locator('.pipeline-rerun')).not.toHaveAttribute(
      'tabindex',
      /.*/,
    );
  });

  test('a redraw that throws says so on the page and inside the dialog, and clears when it recovers', async ({
    page,
  }) => {
    const forges: unknown[] = [forgeHealth('github')];
    await page.clock.install();
    const dialog = await openPanel(page, 'failed', {
      checks: failedCheck,
      forges,
    });
    const pageNote = page.locator('[data-testid="rerun-redraw-note"]');
    const dialogNote = dialog.locator(
      '[data-testid="rerun-redraw-note-dialog"]',
    );
    await expect(dialogNote).toBeHidden();

    // The redraw walks each control's node; make that throw. Only a control's:
    // this page shares its realm with the harness, which reads the same
    // property to look at the notes.
    await page.evaluate(() => {
      const real = Object.getOwnPropertyDescriptor(
        Node.prototype,
        'isConnected',
      ) as PropertyDescriptor;
      (window as unknown as { __real: PropertyDescriptor }).__real = real;
      Object.defineProperty(Node.prototype, 'isConnected', {
        configurable: true,
        get(this: Node) {
          if (this instanceof Element && this.matches('.pipeline-rerun'))
            throw new Error('draw failed');
          return real.get?.call(this);
        },
      });
    });
    // Put back whatever happens: a failure here would otherwise leave it
    // throwing for every later test.
    try {
      await poll(page);
      await expect(pageNote).toBeVisible();
      await expect(pageNote).toContainText('could not be updated');
      await expect(dialogNote).toBeVisible();
      await expect(dialogNote).toContainText('could not be updated');
    } finally {
      await page.evaluate(() => {
        Object.defineProperty(
          Node.prototype,
          'isConnected',
          (window as unknown as { __real: PropertyDescriptor }).__real,
        );
      });
    }
    await poll(page);
    await expect(pageNote).toBeHidden();
    await expect(dialogNote).toBeHidden();
  });

  test('keyboard focus returns to the button when the lock lifts', async ({
    page,
  }) => {
    const forges: unknown[] = [forgeHealth('github')];
    await page.clock.install();
    const dialog = await openPanel(page, 'failed', {
      checks: failedCheck,
      forges,
    });
    await dialog.getByRole('button', { name: 'Rerun failed checks' }).focus();
    forges[0] = forgeHealth('github', { reachable: false });
    await poll(page);
    await expect(dialog.getByRole('button', { name: /rerun/i })).toHaveCount(0);

    forges[0] = forgeHealth('github');
    await poll(page);

    await expect(
      dialog.getByRole('button', { name: 'Rerun failed checks' }),
    ).toBeFocused();
    await expect(dialog.locator('.pipeline-rerun')).not.toHaveAttribute(
      'tabindex',
      /.*/,
    );
  });

  test('a reset far in the future keeps the button away without looping', async ({
    page,
  }) => {
    await page.clock.install();
    const dialog = await openPanel(page, 'failed', {
      checks: failedCheck,
      forges: [forgeHealth('github', { restBudget: spentUntil(60 * 24 * 40) })],
    });
    await expect(dialog.getByRole('button', { name: /rerun/i })).toHaveCount(0);

    await page.route('**/api/v1/main-branches', () => {});
    await page.clock.runFor(11 * 60_000);

    await expect(dialog.getByRole('button', { name: /rerun/i })).toHaveCount(0);
    await expect(dialog.getByRole('status')).toContainText('rate limit');
  });

  test('a forge entry that does not say whether it is reachable does not lock', async ({
    page,
  }) => {
    const dialog = await openPanel(page, 'failed', {
      checks: failedCheck,
      forges: [forgeHealth('github', { reachable: undefined })],
    });

    await expect(
      dialog.getByRole('button', { name: 'Rerun failed checks' }),
    ).toBeVisible();
  });
});
