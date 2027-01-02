import { beforeOpening, board, forgeHealth } from './moved-spec-server';
import {
  AxeBuilder,
  expect,
  type Page,
  type Route,
  test,
} from './pipeline-run-output-harness';

// Moved whole from tests/stopped-blocked-reason.spec.ts (#5931):
// the real Pull requests page is mounted over a stand-in server.

test.beforeEach(({ page }) => beforeOpening(page));

// #4944: a failing-CI row whose auto-merge stopped draws no Merge button. The
// Failed pill says why, so there is no Stopped chip and no "Blocked, CI is
// failing" note beside it (#6482, #4655). The dialog keeps the note.

const REASON = 'Blocked, CI is failing';

const pr = {
  forge: 'github',
  repo: 'alrayyes/forge-dashboard',
  number: 42,
  title: 'chore(deps): bump a library',
  url: 'https://example.com/42',
  author: 'claude',
  draft: false,
  ci: 'failure',
  labels: [],
  createdAt: new Date().toISOString(),
  updatedAt: new Date().toISOString(),
  mergeStatus: 'blocked',
  behind: false,
  autoMergeEnabled: true,
  autoMerge: {
    state: 'stopped',
    code: 'checks_failing',
    message: 'Auto-merge stopped: a check failed.',
  },
  allowedActions: [
    {
      action: 'merge',
      blocked: {
        code: 'checks_failing',
        message: REASON,
        next: '',
        reason: 'ci_failing',
      },
    },
    { action: 'close' },
    { action: 'cancel_auto_merge' },
  ],
};

async function open(page: Page, width: number, mock: object = pr) {
  await page.setViewportSize({ width, height: 900 });
  await page.route('**/api/v1/dashboard*', (route: Route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify(
        board({
          generatedAt: new Date().toISOString(),
          forges: [forgeHealth('github')],
          pullRequests: [mock],
          issues: [],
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

for (const width of [390, 1280]) {
  test(`at ${width}px the row has no Merge button and no Stopped chip`, async ({
    page,
  }) => {
    await open(page, width);
    // Anchored: "Cancel auto-merge" has the word in it.
    await expect(row(page).getByRole('button', { name: /^Merge/ })).toHaveCount(
      0,
    );
    await expect(row(page).locator('.row-action-locked')).toHaveCount(0);
    await expect(row(page).locator('.row-action-note')).toHaveCount(0);
    // A failing check is the CI pill's to say, so there is no Stopped chip and
    // no wait chip (#6482).
    await expect(row(page).locator('.wait-chip')).toHaveCount(0);
    await expect(row(page).locator('.merge-pill.stopped')).toHaveCount(0);
    const results = await new AxeBuilder({ page })
      .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
      .analyze();
    expect(results.violations).toEqual([]);
  });
}

test('a stop on a failing check draws no chip and the switch keeps the server sentence', async ({
  page,
}) => {
  await open(page, 1280);
  await expect(row(page).locator('.wait-chip')).toHaveCount(0);
  await expect(
    row(page).getByRole('switch', { name: 'Auto-merge', exact: true }),
  ).toHaveAccessibleDescription(/Auto-merge stopped: a check failed\./);
});

// #5088, #4655: the server sends the status block with every blocked Merge. The
// row leaves it off, so the failure is said once, by the pill.
const status = {
  code: 'checks_failing',
  message: REASON,
  next: '',
  reason: 'ci_failing',
};
const stopped = { ...pr, status };
const unarmed = {
  ...stopped,
  autoMergeEnabled: false,
  autoMerge: undefined,
  allowedActions: pr.allowedActions.filter(
    (a) => a.action !== 'cancel_auto_merge',
  ),
};

for (const width of [390, 761, 860, 1280]) {
  for (const [name, mock] of [
    ['stopped auto-merge', stopped],
    ['no auto-merge', unarmed],
  ] as const) {
    test(`at ${width}px a failing row with ${name} says it with the pill alone`, async ({
      page,
    }) => {
      await open(page, width, mock);
      await expect(row(page).locator('.ci-pill')).toContainText('Failed');
      await expect(row(page).locator('.status-area')).toHaveCount(0);
      const results = await new AxeBuilder({ page })
        .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
        .analyze();
      expect(results.violations).toEqual([]);
    });
  }
}

test('the dialog of a stopped row says the reason once', async ({ page }) => {
  await open(page, 1280, stopped);
  await row(page).locator("button[id^='details-trigger-']").click();
  const dialog = page.getByRole('dialog');
  // Exact: the note's Help link names the reason too.
  await expect(dialog.getByText(REASON, { exact: true })).toHaveCount(1);
});

test('a stopped row with a queued action draws no reason note', async ({
  page,
}) => {
  await open(page, 1280, {
    ...stopped,
    queued: {
      id: 'q1',
      action: 'update_branch',
      forge: 'github',
      fullName: pr.repo,
      number: pr.number,
      status: 'queued',
      runAt: new Date(Date.now() + 8 * 60_000).toISOString(),
      createdAt: new Date().toISOString(),
    },
  });
  await expect(row(page).locator('.status-area')).toHaveCount(0);
});
