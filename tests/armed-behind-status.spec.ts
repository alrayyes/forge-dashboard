import AxeBuilder from '@axe-core/playwright';
import { expect, type Page, type Route } from '@playwright/test';
import { actionsFooter, openActionsDialog } from './actions-dialog-helper';
import { dashboardBody } from './dashboard-body-helper';
import { type Forge, forgeHealth } from './forge-health-helper';
import fixture from './generated/behind-status.json';
import { rateLimit } from './rate-limit-mock';
import { test } from './server-fixture';

// #3428: an armed pull request that is behind says whether being behind is
// what holds it. Where the repo requires up-to-date branches the forge waits
// for someone to update the branch, so the toggle's description says so. Update
// branch is on the row (#6370) and in the pop-up. Where it doesn't, being behind is
// noise and the real hold (here a cancelled run) is named. A plain armed wait
// draws no chip on the row (#5886).
// The server sends the facts and the status code; the wording is checked in
// web/src/lib/wait-chip.test.ts and the rule in the Go tests.

type MockPR = Record<string, unknown>;

// The pull requests are the ones the server builds, from
// tests/generated/behind-status.json (#3601), so a field the server stops
// sending fails here instead of passing against a hand-written payload.
function armedBehind(overrides: MockPR = {}): MockPR {
  return { ...fixture.pullRequests.strict, ...overrides };
}

const cancelledMessage = fixture.pullRequests.notStrict.autoMerge.message;

async function open(
  page: Page,
  pr: MockPR,
  health = forgeHealth(pr.forge as Forge),
) {
  await page.route('**/api/v1/dashboard/stream*', (route: Route) =>
    route.abort(),
  );
  await page.route('**/api/v1/dashboard*', (route: Route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify(
        dashboardBody({
          generatedAt: new Date().toISOString(),
          forges: [health],
          pullRequests: [pr],
          issues: [],
          openIssueCount: 0,
          repos: [],
          hiddenDrafts: 0,
        }),
      ),
    }),
  );
  await page.goto('/pull-requests.html');
  await expect(page.locator('#pr-rows > .row')).toHaveCount(1);
}

const row = (page: Page) => page.locator('#pr-rows > .row').first();

test.describe('an armed pull request that is behind (#3428)', () => {
  test('where the dashboard updates the branch for auto-merge, it says so and the switch names why (#7082)', async ({
    page,
  }) => {
    await open(
      page,
      armedBehind({
        autoUpdate: { enabled: true, source: 'autoMerge', unavailable: null },
      }),
    );
    await expect(
      row(page).getByRole('switch', { name: 'Auto-merge', checked: true }),
    ).toHaveAccessibleDescription(
      'Waiting for update: The dashboard will update the branch. Auto-merge is waiting for that.',
    );
    const dialog = await openActionsDialog(row(page));
    const update = dialog.getByRole('switch', {
      name: 'Update this branch automatically',
    });
    await expect(update).toBeChecked();
    await expect(update).toHaveAccessibleDescription(
      'On because auto-merge is set. Changing it here applies to this pull request only.',
    );
  });

  test('switched off for the pull request, it says the merge is stuck and offers Update branch', async ({
    page,
  }) => {
    await open(page, armedBehind());
    // The pressed toggle says it is on; the wait is its description (#5886).
    await expect(row(page).locator('.wait-chip')).toHaveCount(0);
    await expect(
      row(page).getByRole('switch', { name: 'Auto-merge', checked: true }),
    ).toHaveAccessibleDescription(
      'Waiting for update: Update the branch to merge. Auto-merge is stuck until then.',
    );
    await expect(row(page)).not.toContainText('Waiting for CI');
    await expect(
      row(page).getByRole('button', { name: 'Update branch', exact: true }),
    ).toBeVisible();

    const dialog = await openActionsDialog(row(page));
    await expect(
      dialog
        .locator('.behind-widget')
        .getByRole('button', { name: 'Update branch' }),
    ).toBeVisible();
    await expect(
      actionsFooter(dialog).getByRole('button', { name: 'Update branch' }),
    ).toHaveCount(0);
  });

  test('where the repo does not require it, being behind is not blamed and the cancelled run is named', async ({
    page,
  }) => {
    await open(page, armedBehind(fixture.pullRequests.notStrict));

    // The row offers Update branch beside the toggle, and no chip (#6360).
    await expect(row(page).locator('.wait-chip')).toHaveCount(0);
    await expect(
      row(page).getByRole('button', { name: 'Update branch', exact: true }),
    ).toBeVisible();
    await expect(
      row(page).getByRole('switch', { name: 'Auto-merge', checked: true }),
    ).toHaveAccessibleDescription(`Waiting for CI. ${cancelledMessage}`);
    await expect(row(page)).not.toContainText('Waiting for update');
    await expect(row(page).locator('.merge-pill.behind')).toHaveText(
      'Behind main',
    );
  });

  test('a refused update (conflict) stays stopped and the armed state stays visible', async ({
    page,
  }) => {
    await open(
      page,
      armedBehind({
        mergeStatus: 'conflicting',
        autoMerge: {
          state: 'stopped',
          code: 'conflict',
          message:
            'Auto-merge stopped: merge conflict. Resolve it on the forge and it carries on.',
        },
        allowedActions: [
          {
            action: 'update_branch',
            blocked: {
              code: 'conflict',
              message: 'Conflicts need fixing by hand.',
            },
          },
          { action: 'cancel_auto_merge' },
          { action: 'close' },
        ],
      }),
    );

    // The conflict is the Conflict chip's to say: no Stopped chip on top
    // (#6482), and the switch's description keeps the server's words.
    await expect(row(page).locator('.merge-pill.stopped')).toHaveCount(0);
    await expect(
      row(page).getByRole('switch', { name: 'Auto-merge', checked: true }),
    ).toHaveAccessibleDescription(
      /Auto-merge stopped: merge conflict\. Resolve it on GitHub and it carries on\./,
    );
  });

  // One test loops both themes and the phone, tablet and desktop widths: the
  // page is the same code in each, so six tests only paid for six loads.
  test('each state fits and has no axe violations in light and dark on a phone, a tablet and a desktop', async ({
    page,
  }) => {
    test.slow();
    const failure = {
      code: 'conflict',
      reason: 'The base branch conflicts with this one.',
      failedAt: '2026-12-12T10:00:00Z',
      retryAt: '2026-12-12T11:00:00Z',
    };
    const states = {
      stuck: armedBehind(),
      updating: armedBehind({
        autoUpdate: { enabled: true, source: 'autoMerge', unavailable: null },
      }),
      failed: armedBehind({
        autoUpdate: {
          enabled: true,
          source: 'autoMerge',
          unavailable: null,
          failure,
        },
      }),
    };
    for (const [state, pr] of Object.entries(states))
      for (const scheme of ['light', 'dark'] as const) {
        for (const [name, width, height] of [
          ['phone', 390, 844],
          ['tablet', 768, 1024],
          ['desktop', 1280, 800],
        ] as const) {
          const where = `${state}, ${name} in ${scheme}`;
          await page.emulateMedia({ colorScheme: scheme });
          await page.setViewportSize({ width, height });
          await page.unrouteAll();
          await open(page, pr);
          await expect(row(page), where).toBeVisible();

          const chip = row(page).getByRole('switch', {
            name: 'Auto-merge',
            checked: true,
          });
          await expect(chip, where).toBeVisible();
          const scrollWidth = await page.evaluate(
            () => document.documentElement.scrollWidth,
          );
          expect(scrollWidth, where).toBeLessThanOrEqual(width);

          const results = await new AxeBuilder({ page })
            .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
            .analyze();
          expect(results.violations, where).toEqual([]);

          const dialog = await openActionsDialog(row(page));
          const open_ = await new AxeBuilder({ page })
            .include('dialog[open]')
            .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
            .analyze();
          expect(open_.violations, `${where}, dialog`).toEqual([]);
          expect(
            await dialog.evaluate((d) => d.scrollWidth <= d.clientWidth),
            `${where}, dialog width`,
          ).toBe(true);
        }
      }
  });
});

// #6339: a behind row says so, by its Update branch button or by the chip. The
// shape is a pull request whose checks are still running, which has no status
// block.
const armedRunning = () =>
  armedBehind({
    ci: 'pending',
    mergeStatus: 'blocked',
    status: { code: 'checks_pending', message: 'Waiting for CI to finish' },
    autoMerge: {
      state: 'waiting',
      code: 'checks_pending',
      message: 'Auto-merge is waiting for checks to finish.',
    },
    allowedActions: [
      {
        action: 'merge',
        blocked: {
          code: 'checks_pending',
          message: 'Waiting for CI to finish',
        },
      },
      { action: 'close' },
      { action: 'update_branch' },
      { action: 'cancel_auto_merge' },
    ],
  });

// A spent rate limit takes Update branch off the row.
const spent = (pr: MockPR) => {
  const reset = new Date(Date.now() + 20 * 60_000).toISOString();
  return forgeHealth(pr.forge as Forge, {
    restBudget: rateLimit(5000, 0, reset),
    graphqlBudget: rateLimit(5000, 0, reset),
  });
};

test('an armed, behind row says so with its chip and its button, whatever it waits on (#6339, #6370)', async ({
  page,
}) => {
  for (const code of ['checks_pending', 'review_required']) {
    await open(page, {
      ...armedRunning(),
      autoMerge: { state: 'waiting', code, message: 'Auto-merge is waiting.' },
    });
    await expect(
      row(page).getByRole('button', { name: 'Update branch', exact: true }),
      code,
    ).toBeVisible();
    await expect(row(page).locator('.merge-pill.behind'), code).toHaveText(
      'Behind main',
    );
    await expect(row(page).getByText('Out of date'), code).toHaveCount(0);
  }
});

test('an armed, behind row with no button says Behind main on a phone, a tablet and a desktop (#6339)', async ({
  page,
}) => {
  for (const width of [390, 768, 1280]) {
    const where = `${width}px`;
    await page.setViewportSize({ width, height: 900 });
    await open(page, armedRunning(), spent(armedRunning()));

    await expect(row(page).locator('.merge-pill.behind'), where).toBeVisible();
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth),
      where,
    ).toBeLessThanOrEqual(width);
    const results = await new AxeBuilder({ page })
      .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
      .analyze();
    expect(results.violations, where).toEqual([]);
  }
});

// The rate limit takes the button away, and the queued wait chip already says
// the fix is under way, armed or not.
test('a behind row with a fix queued for the reset adds no Behind chip (#6339)', async ({
  page,
}) => {
  const pr = armedRunning();
  const unarmed = {
    autoMergeEnabled: false,
    autoMerge: undefined,
    allowedActions: [{ action: 'close' }, { action: 'update_branch' }],
  };
  for (const [action, shape] of [
    ['update_branch', { ...pr, ...unarmed }],
    ['bot_rebase', pr],
  ] as const) {
    await open(
      page,
      {
        ...shape,
        queued: {
          id: 'q1',
          action,
          forge: pr.forge,
          fullName: pr.repo,
          number: pr.number,
          status: 'queued',
          runAt: new Date(Date.now() + 20 * 60_000).toISOString(),
          createdAt: new Date().toISOString(),
        },
      },
      spent(pr),
    );

    await expect(row(page).locator('.wait-chip').first(), action).toBeVisible();
    await expect(row(page).locator('.merge-pill.behind'), action).toHaveCount(
      0,
    );
  }
});

// A stacked child is behind like any other: the server lists Update branch for
// it, so its row says so by that button, armed or not.
test('a behind stacked child says so by its button, armed or not (#6339)', async ({
  page,
}) => {
  const stacked = {
    stackedOn: { number: 1, url: 'https://example.com/pull/1' },
    status: {
      code: 'stacked',
      message: 'Stacked on #1. Merge that one first.',
    },
  };
  const outOfDate = row(page).getByText('Out of date');

  await open(page, {
    ...armedRunning(),
    ...stacked,
    autoMergeEnabled: false,
    autoMerge: undefined,
    allowedActions: [{ action: 'close' }, { action: 'update_branch' }],
  });
  await expect(
    row(page).getByRole('button', { name: 'Update branch' }),
  ).toBeVisible();
  await expect(outOfDate).toHaveCount(0);

  await open(page, { ...armedRunning(), ...stacked });
  await expect(
    row(page).getByRole('button', { name: 'Update branch', exact: true }),
  ).toBeVisible();
  await expect(outOfDate).toHaveCount(0);
});

// #6429: the toggle is left of the row's button, armed or not, so two rows
// never put the pair in opposite order.
test('the Auto-merge switch and the Behind chip Update branch keep their cells, armed or not, on a phone, a tablet and a desktop (#6429)', async ({
  page,
}) => {
  const unarmed = {
    ...armedRunning(),
    autoMergeEnabled: false,
    autoMerge: undefined,
    allowedActions: [
      ...(armedRunning().allowedActions as MockPR[]).slice(0, 3),
      { action: 'auto_merge' },
    ],
  };
  for (const width of [390, 768, 1280]) {
    for (const [state, pr] of [
      ['armed', armedRunning()],
      ['unarmed', unarmed],
    ] as const) {
      const where = `${state} at ${width}px`;
      await page.setViewportSize({ width, height: 900 });
      await open(page, pr);
      const toggle = row(page).getByRole('switch', { name: 'Auto-merge' });
      const update = row(page).getByRole('button', {
        name: 'Update branch',
        exact: true,
      });
      await expect(update, where).toBeVisible();

      // Update branch is the Behind chip's button (#7280) and the switch is
      // the action column's: two cells, never in the other's place.
      await expect(
        row(page).locator('.behind-widget').getByRole('button', {
          name: 'Update branch',
          exact: true,
        }),
        where,
      ).toBeVisible();
      await expect(
        row(page).locator('.row-action-bar').getByRole('switch', {
          name: 'Auto-merge',
        }),
        where,
      ).toBeVisible();

      // Tab order: the chip's button comes first, then the switch, and back.
      await update.focus();
      await page.keyboard.press('Tab');
      await expect(toggle, where).toBeFocused();
      await page.keyboard.press('Shift+Tab');
      await expect(update, where).toBeFocused();

      const results = await new AxeBuilder({ page })
        .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
        .analyze();
      expect(results.violations, where).toEqual([]);
    }
  }
});
