import capabilities from '../../../../tests/generated/forge-capabilities.json';
import { dashboardBody, details } from '../data/pull-request-merge-fixtures';
import {
  AxeBuilder,
  expect,
  type Locator,
  openActionsDialog,
  type Page,
  type Route,
  test,
} from './pipeline-run-output-harness';

// The merge endpoint answers a refused merge with a structured result
// (components.schemas.ActionError): a `code` and a short `message`. These
// tests mock that response and check the row and toast render it. The
// code decisions themselves are tested in Go (internal/dashboard).
//
// What Merge shares with every other action is not repeated here: it relies on
// Close's full set in web/src/routes/(app)/dashboard-action-refusals.component.ts for already_closed,
// permission, a refusal with no code, an earlier failure line clearing, and the
// axe scan of a Merged row. A settled row is item-level, not action-level, so
// that scan sees the same markup; if it ever becomes action-specific, scan it
// here too (#1380).
//
// The conflict sentence is not repeated either: Go pins it
// (TestPullRequestMerge_RefusedWithAConflict_AnswersConflictFromTheReRead).
// No test here sends blocked_by_protection: Go pins its classification, and
// the only locked row for a not-mergeable refusal (a Retry in place of Merge)
// is asserted by the not-mergeable (409) case in pull-request-merge.component.ts,
// which also keeps Merge's permission lock: Merge is not a driver of the shared
// set.
// Moved whole from tests/pull-request-merge-refusal.spec.ts (#5931).

// The live stream fails, as the aborted request did.
test.beforeEach(async ({ page }) => {
  await page.route('**/api/v1/pull-requests/details*', (route) =>
    route.fulfill({ json: details }),
  );
  await page.addInitScript(() => {
    window.EventSource = class extends EventTarget {
      readyState = 2;
      onerror: ((e: Event) => void) | null = null;
      constructor() {
        super();
        setTimeout(() => {
          const failure = new Event('error');
          this.dispatchEvent(failure);
          this.onerror?.(failure);
        });
      }
      close() {}
    } as unknown as typeof EventSource;
  });
});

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
  headSha?: string;
}

const REPO = 'alrayyes/forge-dashboard';

// `forge-health-helper` and `actions-dialog-helper` import Playwright: the parts
// used here.
const forgeHealth = (forge: 'github') => ({
  forge,
  reachable: true,
  repoCount: 1,
  capabilities: { ...capabilities.forges[forge] },
});

const actionsFooter = (dialog: Locator) => dialog.locator('.details-footer');

function makePR(): MockPR {
  return {
    forge: 'github',
    repo: REPO,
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

function mockBoard(page: Page, prs: MockPR[]) {
  return page.route('**/api/v1/dashboard*', (route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: snapshot(prs),
    }),
  );
}

function mockRefresh(page: Page, prs: MockPR[]) {
  return page.route('**/api/v1/dashboard/refresh', (route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: snapshot(prs),
    }),
  );
}

function refuse(page: Page, status: number, body: Record<string, unknown>) {
  return page.route('**/api/v1/pull-requests/merge', (route: Route) =>
    route.fulfill({
      status,
      contentType: 'application/json',
      body: JSON.stringify(body),
    }),
  );
}

async function confirmMerge(page: Page) {
  const row = page.locator('#pr-rows .row').first();
  await row.getByRole('button', { name: 'Merge' }).click();
  await row.getByRole('button', { name: 'Confirm merge?' }).click();
  return row;
}

test.describe('a refused merge explains itself from the server code', () => {
  test('already_merged: the row reads Merged, a polite toast says so, and the row is gone on the next snapshot', async ({
    page,
  }) => {
    const pr = makePR();
    await mockBoard(page, [pr]);
    // The forge still lists the PR open for a moment (the lag in #750).
    await mockRefresh(page, [pr]);
    await refuse(page, 409, {
      error: 'github: PUT .../merge: Pull Request is not mergeable',
      code: 'already_merged',
      message: 'This pull request was already merged.',
    });
    await page.goto('/pull-requests.html');

    const row = await confirmMerge(page);

    await expect(row.locator('.row-settled')).toHaveText('Merged');
    await expect(row.getByRole('button', { name: 'Merge' })).toHaveCount(0);
    const toast = page.locator('#feedback-toasts .feedback-toast');
    await expect(toast).toContainText(`${REPO}#42`);
    await expect(toast).toContainText(/already merged/i);
    await expect(toast).toHaveAttribute('data-kind', 'success');
    await expect(row.locator('.row-feedback')).toHaveCount(0);
    await expect(page.locator('#error-banner')).toHaveCount(0);
    // The confirm button is gone, so focus is on the row's title (#6189).
    await expect(row.locator("button[id^='details-trigger-']")).toBeFocused();
  });

  test('a merge that succeeds keeps focus on the page while the forge still lists it', async ({
    page,
  }) => {
    await mockBoard(page, [makePR()]);
    await mockRefresh(page, [makePR()]);
    await page.route('**/api/v1/pull-requests/merge', (route) =>
      route.fulfill({ status: 204 }),
    );
    await page.goto('/pull-requests.html');

    const row = await confirmMerge(page);

    await expect(page.locator('#feedback-toasts')).toContainText('Merged.');
    // The row left on the 204 (#6431) and the old snapshot lists it again.
    await expect(row.getByRole('button', { name: 'Merge' })).toBeVisible();
    await expect(page.locator('body')).not.toBeFocused();
  });

  test('already_merged: the row drops off straight away when the refresh shows it gone', async ({
    page,
  }) => {
    await mockBoard(page, [makePR()]);
    await mockRefresh(page, []);
    await refuse(page, 409, {
      error: 'x',
      code: 'already_merged',
      message: 'This pull request was already merged.',
    });
    await page.goto('/pull-requests.html');

    await confirmMerge(page);

    await expect(page.locator('#pr-rows .row')).toHaveCount(0);
    await expect(page.locator('#feedback-toasts')).toContainText(
      /already merged/i,
    );
  });

  test('rate_limited: locks Merge with no Retry and says when it resets, from resetsAt', async ({
    page,
  }) => {
    await mockBoard(page, [makePR()]);
    await refuse(page, 429, {
      error: 'github: rate limit exceeded',
      code: 'rate_limited',
      message:
        "The forge's API rate limit is reached. Try again once it resets.",
      resetsAt: new Date(Date.now() + 20 * 60000).toISOString(),
    });
    await page.goto('/pull-requests.html');

    const row = await confirmMerge(page);

    const button = row.getByRole('button', { name: 'Merge', exact: true });
    await expect(button).toHaveAttribute('aria-disabled', 'true');
    await expect(row.getByRole('button', { name: 'Retry' })).toHaveCount(0);
    await expect(button).toHaveAccessibleDescription(/rate limit reached/i);
    await expect(button).toHaveAccessibleDescription(/in \d+ min/);
    await expect(
      page.locator('#feedback-toasts .feedback-toast[data-kind="error"]'),
    ).toBeVisible();
    await expect(row.locator('.row-feedback-text')).toBeVisible();

    // The dialog's footer has no hover bubble to carry the reason, so it
    // prints it as a note at the top of the body (#7283).
    const dialog = await openActionsDialog(row);
    await expect(
      dialog.locator('.details-notes .row-action-note-reason'),
    ).toHaveText(/rate limit/i);
    await expect(
      actionsFooter(dialog).locator('.row-action-note-reason'),
    ).toHaveCount(0);
  });

  test('unknown: shows the forge text and keeps Merge clickable', async ({
    page,
  }) => {
    await mockBoard(page, [makePR()]);
    await refuse(page, 502, {
      error: 'github: PUT .../merge: EOF',
      code: 'unknown',
      message: 'EOF',
    });
    await page.goto('/pull-requests.html');

    const row = await confirmMerge(page);

    // An unlocked failure is an error toast, not a page banner.
    const failed = page.locator(
      '#feedback-toasts .feedback-toast[data-kind="error"]',
    );
    await expect(failed).toContainText('EOF');
    // The row's own line carries the reason and its actions at once.
    await expect(row.locator('.row-feedback-text')).toContainText('EOF');
    await expect(page.locator('#error-banner')).toHaveCount(0);
    const button = row.getByRole('button', { name: 'Merge', exact: true });
    await expect(button).toBeEnabled();
    await expect(button).not.toHaveAttribute('aria-disabled', 'true');
  });

  for (const refusal of [
    {
      name: 'rate_limited',
      status: 429,
      body: {
        error: 'github: rate limit exceeded',
        code: 'rate_limited',
        message:
          "The forge's API rate limit is reached. Try again once it resets.",
      },
      // The client words a rate limit itself, from the code.
      shown: 'GitHub API rate limit reached',
    },
    {
      name: 'not_mergeable',
      status: 409,
      body: {
        error: 'x',
        code: 'not_mergeable',
        message: 'This pull request is not mergeable yet.',
      },
    },
    {
      name: 'a plain error',
      status: 500,
      body: { error: 'boom', code: 'unknown', message: 'Something broke.' },
    },
  ]) {
    test(`${refusal.name}: the row line shows the reason at once, the reason is announced once, and the row line stays when the toast is dismissed`, async ({
      page,
    }) => {
      await mockBoard(page, [makePR()]);
      await refuse(page, refusal.status, refusal.body);
      await page.goto('/pull-requests.html');

      const row = await confirmMerge(page);

      const toast = page.locator(
        '#feedback-toasts .feedback-toast[data-kind="error"]',
      );
      const shown = refusal.shown ?? (refusal.body.message as string);
      await expect(toast).toContainText(shown);
      // The row's line says it at once, beside the toast.
      await expect(row.locator('.row-feedback-text')).toContainText(shown);
      // The live region still speaks it, once, and it isn't an alert.
      await expect(page.locator('#feedback-live')).toContainText(shown);
      await expect(page.locator('[role="alert"]')).toHaveCount(0);

      // With the toast gone the row's line is still there.
      await toast.getByRole('button', { name: /dismiss/i }).click();
      await expect(toast).toHaveCount(0);
      await expect(row.locator('.row-feedback-text')).toBeVisible();
      await expect(row.locator('.row-feedback-text')).toContainText(shown);
    });
  }

  test('a refused row and its toast have no axe-core violations', async ({
    page,
  }) => {
    await mockBoard(page, [makePR()]);
    await refuse(page, 409, {
      error: 'x',
      code: 'conflict',
      message: 'Merge conflict. Resolve it on the forge, then merge.',
    });
    await page.goto('/pull-requests.html');

    const row = await confirmMerge(page);
    await expect(
      page.locator('#feedback-toasts .feedback-toast[data-kind="error"]'),
    ).toBeVisible();
    await expect(row.locator('.row-feedback-text')).toBeVisible();

    const results = await new AxeBuilder({ page })
      .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
      .analyze();
    expect(results.violations).toEqual([]);
  });
});

test.describe('a merge is pinned to the head the page showed', () => {
  const SHOWN = 'a'.repeat(40);
  const PUSHED = 'b'.repeat(40);
  const moved = {
    error: 'x',
    code: 'head_moved',
    message:
      'The branch changed since you looked at it, so nothing was merged.',
  };

  /** Refuses every merge as moved, and keeps what each one sent. */
  async function refuseAsMoved(page: Page) {
    const sent: (string | undefined)[] = [];
    await page.route('**/api/v1/pull-requests/merge', (route) => {
      const body = route.request().postDataJSON() as {
        expectedHeadSha?: string;
      };
      sent.push(body.expectedHeadSha);
      return route.fulfill({ status: 409, json: moved });
    });
    return sent;
  }

  for (const width of [390, 768, 1280]) {
    test(`a moved head is said, read again, and the next merge sends the new one, at ${width}px`, async ({
      page,
    }) => {
      await page.setViewportSize({ width, height: 900 });
      await mockBoard(page, [{ ...makePR(), headSha: SHOWN }]);
      await mockRefresh(page, [
        { ...makePR(), title: 'Pushed to', headSha: PUSHED },
      ]);
      const sent = await refuseAsMoved(page);
      await page.goto('/pull-requests.html');

      const row = await confirmMerge(page);

      await expect(row.locator('.row-feedback')).toContainText(
        'The branch changed',
      );
      await expect(row).toContainText('Pushed to');
      const { violations } = await new AxeBuilder({ page }).analyze();
      expect(violations).toEqual([]);

      // By keyboard: without the app's header above the board, the toast lies
      // over the row's Retry at this width.
      await row.getByRole('button', { name: 'Retry' }).press('Enter');
      await row.getByRole('button', { name: 'Confirm merge?' }).click();
      await expect.poll(() => sent).toEqual([SHOWN, PUSHED]);
    });
  }

  test('a refresh inside the cooldown is asked again, so the new head arrives', async ({
    page,
  }) => {
    await mockBoard(page, [{ ...makePR(), headSha: SHOWN }]);
    // The first answer is the cooldown's: the old snapshot and how long to wait.
    let refreshes = 0;
    await page.route('**/api/v1/dashboard/refresh', (route) => {
      const first = ++refreshes === 1;
      const pr = first
        ? { ...makePR(), headSha: SHOWN }
        : { ...makePR(), title: 'Pushed to', headSha: PUSHED };
      return route.fulfill({
        status: 200,
        contentType: 'application/json',
        headers: first ? { 'Retry-After': '1' } : {},
        body: snapshot([pr]),
      });
    });
    await refuseAsMoved(page);
    await page.goto('/pull-requests.html');

    const row = await confirmMerge(page);

    await expect(row).toContainText('Pushed to');
  });

  test('the dialog sends the head too', async ({ page }) => {
    await mockBoard(page, [{ ...makePR(), headSha: SHOWN }]);
    await mockRefresh(page, [{ ...makePR(), headSha: SHOWN }]);
    const sent = await refuseAsMoved(page);
    await page.goto('/pull-requests.html');

    const dialog = await openActionsDialog(
      page.locator('#pr-rows .row').first(),
    );
    const footer = actionsFooter(dialog);
    await footer.getByRole('button', { name: 'Merge' }).click();
    await footer.getByRole('button', { name: 'Confirm merge?' }).click();

    await expect.poll(() => sent).toEqual([SHOWN]);
  });
});
