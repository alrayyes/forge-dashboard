import AxeBuilder from '@axe-core/playwright';
import { expect, type Locator, type Page, type Route } from '@playwright/test';
import { actionError } from './action-error-helper';
import { viaActionsDialog } from './actions-dialog-helper';
import { serveChecks } from './checks-feed-helper';
import { PIPELINE } from './ci-pill-name-helper';
import { dashboardBody } from './dashboard-body-helper';
import { forgeHealth } from './forge-health-helper';
import { test } from './server-fixture';
import { dismissToasts } from './toast-helper';

// A failed action keeps its plain sentence on the row, and a Copy button
// beside it copies what the server really answered: the status, the body as
// received (the raw `error` included) and the action's context, so the real
// forge text can be pasted into a ticket or a chat.
// https://github.com/alrayyes/forge-dashboard/issues/1323

const REPO = 'alrayyes/obsidian';
const RAW =
  'forgejo: POST /repos/alrayyes/obsidian/issues/244/labels: 403 raw refusal text from the forge';

function makePR(overrides: Record<string, unknown> = {}) {
  return {
    forge: 'forgejo',
    repo: REPO,
    number: 244,
    title: 'Update dependency foo to v2',
    url: 'https://example.com/244',
    author: 'claude',
    draft: false,
    ci: 'success',
    labels: [],
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
    mergeStatus: 'mergeable',
    behind: true,
    allowedActions: [
      { action: 'merge' },
      { action: 'close' },
      { action: 'auto_merge' },
      { action: 'update_branch' },
      { action: 'renovate_rebase' },
    ],
    ...overrides,
  };
}

async function open(page: Page, pr = makePR()) {
  const answer = (route: Route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify(
        dashboardBody({
          generatedAt: new Date().toISOString(),
          forges: [forgeHealth('forgejo')],
          pullRequests: [pr],
          issues: [],
        }),
      ),
    });
  await page.route('**/api/v1/dashboard/stream*', (r: Route) => r.abort());
  await page.route('**/api/v1/dashboard*', answer);
  await page.route('**/api/v1/dashboard/refresh*', answer);
  await page.goto('/pull-requests.html');
  await expect(page.locator('#pr-rows .row').first()).toBeVisible();
  return page.locator('#pr-rows .row').first();
}

const refuse = (page: Page, endpoint: string, status: number, body: object) =>
  page.route(`**/api/v1/pull-requests/${endpoint}`, (route: Route) =>
    route.fulfill({
      status,
      contentType: 'application/json',
      body: JSON.stringify(body),
    }),
  );

const REFUSAL = actionError({ error: RAW, code: 'unknown' });

// Every way to start an action that can fail, ending with the failure showing.
const ACTIONS: {
  name: string;
  endpoint: string;
  action: string;
  start: (row: Locator) => Promise<void>;
}[] = [
  {
    name: 'Merge',
    endpoint: 'merge',
    action: 'merge',
    start: (row) =>
      viaActionsDialog(row, async (footer) => {
        await footer
          .getByRole('button', { name: 'Merge', exact: true })
          .click();
        await footer.getByRole('button', { name: 'Confirm merge?' }).click();
      }),
  },
  {
    name: 'Close',
    endpoint: 'close',
    action: 'close',
    start: (row) =>
      viaActionsDialog(row, async (footer) => {
        await footer
          .getByRole('button', { name: 'Close pull request', exact: true })
          .click();
        await footer
          .getByRole('button', { name: 'Confirm close pull request?' })
          .click();
      }),
  },
  {
    name: 'Update branch',
    endpoint: 'update-branch',
    action: 'update-branch',
    start: (row) =>
      viaActionsDialog(row, async (footer) => {
        await footer.getByRole('button', { name: 'Update branch' }).click();
      }),
  },
  {
    name: 'Enable auto-merge',
    endpoint: 'auto-merge',
    action: 'auto-merge',
    start: (row) =>
      viaActionsDialog(row, async (footer) => {
        await footer.getByRole('button', { name: 'Enable auto-merge' }).click();
      }),
  },
  {
    name: 'Renovate: Rebase',
    endpoint: 'renovate-rebase',
    action: 'renovate',
    start: (row) =>
      viaActionsDialog(row, async (footer) => {
        await footer.getByRole('button', { name: 'Renovate: Rebase' }).click();
      }),
  },
];

const copyIn = (scope: Locator) =>
  scope.getByRole('button', { name: 'Copy error', exact: true });

async function readClipboard(page: Page): Promise<Record<string, unknown>> {
  return JSON.parse(await page.evaluate(() => navigator.clipboard.readText()));
}

test.describe('Copy error on a failed action (#1323)', () => {
  test.beforeEach(async ({ context }) => {
    await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  });

  for (const a of ACTIONS) {
    test(`${a.name}: a Copy button sits beside the failure on the row`, async ({
      page,
    }) => {
      await refuse(page, a.endpoint, 403, REFUSAL);
      const row = await open(page);
      await a.start(row);
      await dismissToasts(page);

      const line = row.locator('.row-feedback-line[data-phase="failed"]');
      await expect(line).toBeVisible();
      await expect(copyIn(line)).toBeVisible();
    });
  }

  // Dependabot's Rebase and Recreate share one feedback key, so the copied
  // action has to say which of the two failed.
  for (const verb of ['Rebase', 'Recreate'] as const) {
    test(`Dependabot ${verb} copies which command it was`, async ({ page }) => {
      await page.route(
        '**/api/v1/pull-requests/dependabot-action',
        (route: Route) =>
          route.fulfill({
            status: 403,
            contentType: 'application/json',
            body: JSON.stringify(REFUSAL),
          }),
      );
      const row = await open(
        page,
        makePR({
          forge: 'github',
          behind: false,
          allowedActions: [
            { action: 'merge' },
            { action: 'dependabot_rebase' },
            { action: 'dependabot_recreate' },
          ],
        }),
      );
      await viaActionsDialog(row, async (footer) => {
        await footer
          .getByRole('button', { name: `Dependabot: ${verb}`, exact: true })
          .click();
        if (verb === 'Recreate')
          await footer
            .getByRole('button', { name: 'Confirm recreate?', exact: true })
            .click();
      });
      // The row's line has Copy at once, beside the toast.
      await copyIn(row.locator('.row-feedback-line')).click();

      expect((await readClipboard(page)).action).toBe(
        `dependabot-${verb.toLowerCase()}`,
      );
    });
  }

  test('the row keeps showing the plain sentence, never the raw text', async ({
    page,
  }) => {
    await refuse(page, 'renovate-rebase', 403, REFUSAL);
    const row = await open(page);
    await ACTIONS[4].start(row);

    await expect(row.locator('.row-feedback-line')).toContainText(
      'The forge refused this action and gave no reason.',
    );
    await expect(row.locator('.row-feedback-line')).not.toContainText(
      'raw refusal text',
    );
  });

  // The forge failing on its own side is not a refusal: the row says so and to
  // try again, and Copy holds the status the forge answered with and its
  // request id, which is what its support asks for.
  // https://github.com/alrayyes/forge-dashboard/issues/2029
  test("a forge's own server error says to try again, and Copy holds its status and request id", async ({
    page,
  }) => {
    const sentence = 'The forge had a server error. Try again in a moment.';
    await refuse(page, 'update-branch', 502, {
      error: sentence,
      code: 'forge_error',
      message: sentence,
      upstreamStatus: 500,
      requestId: 'DC37:31D3AC:5E7D4F9:83EE23F:6AD77763',
    });
    const row = await open(page);
    await ACTIONS[2].start(row);
    await dismissToasts(page);

    const line = row.locator('.row-feedback-line[data-phase="failed"]');
    await expect(line).toContainText(sentence);
    await expect(line).not.toContainText('Server Error');
    await copyIn(line).click();

    expect((await readClipboard(page)).response).toMatchObject({
      code: 'forge_error',
      upstreamStatus: 500,
      requestId: 'DC37:31D3AC:5E7D4F9:83EE23F:6AD77763',
    });
  });

  test('Copy puts one JSON object on the clipboard: status, the body as received, the action, the pull request and a time', async ({
    page,
  }) => {
    await refuse(page, 'renovate-rebase', 403, REFUSAL);
    const row = await open(page);
    await ACTIONS[4].start(row);
    await dismissToasts(page);
    await copyIn(row).click();

    const payload = await readClipboard(page);
    expect(payload).toMatchObject({
      status: 403,
      response: REFUSAL,
      action: 'renovate',
      forge: 'forgejo',
      repo: REPO,
      number: 244,
    });
    expect(Date.parse(String(payload.at))).not.toBeNaN();
  });

  test('a failure with only the network has Copy too, holding the action and the browser’s error', async ({
    page,
  }) => {
    await page.route(
      '**/api/v1/pull-requests/renovate-rebase',
      (route: Route) => route.abort(),
    );
    const row = await open(page);
    await ACTIONS[4].start(row);
    await dismissToasts(page);
    await copyIn(row).click();

    const payload = await readClipboard(page);
    expect(payload).toMatchObject({
      status: null,
      action: 'renovate',
      repo: REPO,
      number: 244,
    });
    expect(String(payload.networkError).length).toBeGreaterThan(0);
  });

  test('a body that is not JSON is copied as the text it was', async ({
    page,
  }) => {
    await page.route('**/api/v1/pull-requests/merge', (route: Route) =>
      route.fulfill({
        status: 502,
        contentType: 'text/html',
        body: '<html>Bad Gateway from the proxy</html>',
      }),
    );
    const row = await open(page);
    await ACTIONS[0].start(row);
    await dismissToasts(page);
    await copyIn(row).click();

    expect((await readClipboard(page)).response).toBe(
      '<html>Bad Gateway from the proxy</html>',
    );
  });

  test('the row has Copy while its toast is up, and the toast leaves it to the row', async ({
    page,
  }) => {
    await refuse(page, 'renovate-rebase', 403, REFUSAL);
    const row = await open(page);
    await ACTIONS[4].start(row);

    const toast = page.locator('#feedback-toasts .feedback-toast');
    await expect(toast).toBeVisible();
    await expect(copyIn(toast)).toHaveCount(0);
    await copyIn(row.locator('.row-feedback-line')).click();
    expect((await readClipboard(page)).response).toEqual(REFUSAL);
  });

  test('it is reachable by keyboard and Enter copies', async ({ page }) => {
    await refuse(page, 'renovate-rebase', 403, REFUSAL);
    const row = await open(page);
    await ACTIONS[4].start(row);
    await dismissToasts(page);

    const copy = copyIn(row);
    await copy.focus();
    await expect(copy).toBeFocused();
    await page.keyboard.press('Enter');

    expect((await readClipboard(page)).status).toBe(403);
  });

  test('has no axe-core violations in the failure journey', async ({
    page,
  }) => {
    await refuse(page, 'renovate-rebase', 403, REFUSAL);
    const row = await open(page);
    await ACTIONS[4].start(row);
    await dismissToasts(page);
    await expect(copyIn(row)).toBeVisible();

    expect(
      (
        await new AxeBuilder({ page })
          .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
          .analyze()
      ).violations,
    ).toEqual([]);
  });
});

// Copy also carries the row's state, named field by field, so a bug report
// shows what the dashboard knew when the action failed.
test.describe('Copy error carries the row state', () => {
  test.use({ viewport: { width: 390, height: 844 } });

  test.beforeEach(async ({ page }) => {
    // A stubbed clipboard: the page's own writes land in window.__copied.
    await page.addInitScript(() => {
      (window as unknown as { __copied: string[] }).__copied = [];
      Object.defineProperty(navigator, 'clipboard', {
        value: {
          writeText: (text: string) => {
            (window as unknown as { __copied: string[] }).__copied.push(text);
            return Promise.resolve();
          },
        },
        configurable: true,
      });
    });
  });

  test('the copy holds the failure and the row state, and nothing about people', async ({
    page,
  }) => {
    await refuse(page, 'renovate-rebase', 403, REFUSAL);
    const row = await open(
      page,
      makePR({
        headSha: 'b'.repeat(40),
        conflictConfirmed: false,
        checks: {
          passed: 2,
          running: 0,
          waiting: 0,
          failed: 1,
          skipped: 0,
          unknown: 0,
        },
        authorAvatarUrl: 'https://avatars.example/claude.png',
        author: 'claude',
        body: 'Private description',
      }),
    );
    await ACTIONS[4].start(row);
    await dismissToasts(page);

    const copy = copyIn(row.locator('.row-feedback-line'));
    await expect(copy).toHaveText('Copy error');
    await copy.click();
    await expect(page.locator('#copy-error-status')).not.toBeEmpty();

    const [text] = await page.evaluate(
      () => (window as unknown as { __copied: string[] }).__copied,
    );
    const payload = JSON.parse(text);
    expect(payload.response).toEqual(REFUSAL);
    expect(payload.state).toMatchObject({
      forge: 'forgejo',
      repo: REPO,
      number: 244,
      headSha: 'b'.repeat(40),
      mergeStatus: 'mergeable',
      conflictConfirmed: false,
      behind: true,
      checks: {
        passed: 2,
        running: 0,
        waiting: 0,
        failed: 1,
        skipped: 0,
        unknown: 0,
      },
    });
    expect(
      payload.state.allowedActions.map((a: { action: string }) => a.action),
    ).toContain('renovate_rebase');
    expect(text).not.toContain('Update dependency foo');
    expect(text).not.toContain('avatars.example');
    expect(text).not.toContain('Private description');
    expect(text).not.toContain('example.com/244');
  });

  test('the outcome is announced, and the journey passes axe', async ({
    page,
  }) => {
    await refuse(page, 'renovate-rebase', 403, REFUSAL);
    const row = await open(page);
    await ACTIONS[4].start(row);
    await dismissToasts(page);

    await copyIn(row.locator('.row-feedback-line')).click();
    await expect(page.locator('#copy-error-status')).toHaveText(
      'Copied the error and the row state to the clipboard.',
    );
    expect(
      (
        await new AxeBuilder({ page })
          .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
          .analyze()
      ).violations,
    ).toEqual([]);
  });
});

// Rerun failed checks fails inside the pipeline panel, not on the row, so its
// failure has its own line there (#1323, criterion 1).
test.describe('Copy error on a failed Rerun failed checks (#1323)', () => {
  test.beforeEach(async ({ context }) => {
    await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  });

  async function openPanel(page: Page) {
    await serveChecks(page, () => [
      {
        name: 'test',
        status: 'completed',
        conclusion: 'failure',
        runId: 1,
        url: '',
        required: true,
      },
    ]);
    const row = await open(
      page,
      makePR({
        ci: 'failure',
        allowedActions: [{ action: 'merge' }, { action: 'rerun_checks' }],
      }),
    );
    await row.getByRole('button', PIPELINE).click();
    return page.getByRole('dialog', { name: 'Pipeline checks' });
  }

  test('the refusal shows its plain sentence with a Copy button beside it', async ({
    page,
  }) => {
    await refuse(page, 'rerun-checks', 403, REFUSAL);
    const dialog = await openPanel(page);
    await dialog.getByRole('button', { name: 'Rerun failed checks' }).click();

    await expect(dialog.locator('.pipeline-error')).toContainText(
      'The forge refused this action and gave no reason.',
    );
    await expect(copyIn(dialog)).toBeVisible();
  });

  test('Copy holds the status, the body as received and the pull request', async ({
    page,
  }) => {
    await refuse(page, 'rerun-checks', 403, REFUSAL);
    const dialog = await openPanel(page);
    await dialog.getByRole('button', { name: 'Rerun failed checks' }).click();
    await copyIn(dialog).click();

    expect(await readClipboard(page)).toMatchObject({
      status: 403,
      response: REFUSAL,
      action: 'rerun-checks',
      forge: 'forgejo',
      repo: REPO,
      number: 244,
    });
  });

  test('a rerun that goes through has no Copy', async ({ page }) => {
    await page.route('**/api/v1/pull-requests/rerun-checks', (route: Route) =>
      route.fulfill({ status: 204 }),
    );
    const dialog = await openPanel(page);
    await dialog.getByRole('button', { name: 'Rerun failed checks' }).click();

    await expect(dialog.getByRole('status')).toContainText(
      'The new results show here',
    );
    await expect(copyIn(dialog)).toHaveCount(0);
  });

  test('trying again clears the earlier Copy', async ({ page }) => {
    const answer: { fail: boolean } = { fail: true };
    await page.route('**/api/v1/pull-requests/rerun-checks', (route: Route) =>
      answer.fail
        ? route.fulfill({
            status: 403,
            contentType: 'application/json',
            body: JSON.stringify(REFUSAL),
          })
        : route.fulfill({ status: 204 }),
    );
    const dialog = await openPanel(page);
    const rerun = dialog.getByRole('button', { name: 'Rerun failed checks' });
    await rerun.click();
    await expect(copyIn(dialog)).toBeVisible();

    answer.fail = false;
    await rerun.click();

    await expect(dialog.getByRole('status')).toContainText(
      'The new results show here',
    );
    await expect(copyIn(dialog)).toHaveCount(0);
  });

  test('has no axe-core violations with the failure showing', async ({
    page,
  }) => {
    await refuse(page, 'rerun-checks', 403, REFUSAL);
    const dialog = await openPanel(page);
    await dialog.getByRole('button', { name: 'Rerun failed checks' }).click();
    await expect(copyIn(dialog)).toBeVisible();

    expect(
      (
        await new AxeBuilder({ page })
          .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
          .analyze()
      ).violations,
    ).toEqual([]);
  });
});

test.describe('Copy error without a clipboard (#1323)', () => {
  test.beforeEach(async ({ page }) => {
    // An insecure context or a refused permission: writeText rejects.
    await page.addInitScript(() => {
      Object.defineProperty(navigator, 'clipboard', {
        value: {
          writeText: () => Promise.reject(new Error('NotAllowedError')),
        },
        configurable: true,
      });
    });
  });

  test('a row’s Copy shows the details box instead of failing silently', async ({
    page,
  }) => {
    await refuse(page, 'renovate-rebase', 403, REFUSAL);
    const row = await open(page);
    await ACTIONS[4].start(row);
    await dismissToasts(page);
    await copyIn(row).click();

    // Which box, what it holds and where it sits are in the CopyDetails
    // stories; this proves the row's button reaches it.
    await expect(
      row.getByRole('textbox', { name: 'Error details' }),
    ).toBeVisible();
    await expect(page.locator('#copy-error-status')).toHaveText(
      "Couldn't use the clipboard. The details are shown to select and copy.",
    );
  });
});
