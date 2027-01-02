import { actionError } from '../../../../tests/action-error-helper';
import {
  allowedActionsFixture,
  outputFor,
} from '../../../../tests/allowed-actions-stand-in';
import { waitOutConfirmGuard as waitOutGuard } from '../../../../tests/confirm-guard-helper';
import { emptyDetails, fullDashboard } from '../data/pull-dashboard-fixture';
import {
  AxeBuilder,
  expect,
  type Locator,
  onHarness,
  openActionsDialog,
  type Page,
  type Route,
  test,
} from './pipeline-run-output-harness';

// Moved whole from tests/pull-request-close.spec.ts (#5931): one page over a
// stand-in server, with no navigation. The harness gives the test bodies the
// part of Playwright's API they were written in.

const waitOutConfirmGuard = onHarness(waitOutGuard);

// actions-dialog-helper and toast-helper import Playwright: the parts used here.
const actionsFooter = (dialog: Locator) => dialog.locator('.details-footer');

async function closeActionsDialog(dialog: Locator) {
  await dialog.getByRole('button', { name: 'Close details' }).click();
  await expect(dialog).toBeHidden();
}

async function openPill(dialog: Locator) {
  const pill = dialog.locator('#details-state-pill');
  await pill.click();
  await expect(pill).toHaveAttribute('aria-expanded', 'true');
}

const closeItem = (dialog: Locator) =>
  dialog.getByRole('menuitem', { name: 'Close pull request', exact: true });

async function closeFromPill(dialog: Locator) {
  await openPill(dialog);
  await closeItem(dialog).click();
}

async function closeMenuItem(dialog: Locator) {
  await openPill(dialog);
  return closeItem(dialog);
}

async function dismissToasts(page: Page) {
  const toasts = page.locator('#feedback-toasts .feedback-toast');
  await expect(toasts.first()).toBeVisible();
  while (toasts.all().length > 0) {
    await toasts
      .first()
      .getByRole('button', { name: /^Dismiss/ })
      .click();
  }
}

// The page starts with a live stream that never connects. A refresh that a
// test does not answer itself finds nothing left.
test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => {
    window.EventSource = class extends EventTarget {
      readyState = 0;
      close() {
        this.readyState = 2;
      }
    } as unknown as typeof EventSource;
  });
  await page.route('**/api/v1/pull-requests/details*', (route: Route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify(emptyDetails()),
    }),
  );
  await page.route('**/api/v1/dashboard/refresh', (route: Route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify(fullDashboard([])),
    }),
  );
});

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
  allowedActions?: { action: string; primary?: boolean }[];
}

function makePR(overrides: Partial<MockPR> = {}): MockPR {
  const pr: MockPR = {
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
    mergeStatus: 'blocked',
    ...overrides,
  };
  // What the server answers for this row (allowedActions, status, kind,
  // outOfDate), read from the generated table. A test's own wins.
  return { ...outputFor(allowedActionsFixture, pr), ...pr };
}

function mockDashboard(page: Page, pr?: MockPR) {
  return page.route('**/api/v1/dashboard*', (route: Route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify(fullDashboard(pr ? [pr] : [])),
    }),
  );
}

// Close is in the row's dialog footer, with the Hide items. Opens the dialog
// and returns its footer and Close button.
async function openCloseInDialog(row: Locator) {
  const dialog = await openActionsDialog(row);
  const footer = actionsFooter(dialog);
  return {
    dialog,
    footer,
    close: footer.getByRole('button', {
      name: 'Close pull request',
      exact: true,
    }),
  };
}

test.describe('pull request close button', () => {
  // mergeStatus: 'blocked' throughout — Close is offered regardless of
  // mergeability (a PR that can't be merged is often exactly the one that
  // needs closing), but only in the pop-up. The one row button it gets is on
  // an empty pull request, where nothing is left to merge.
  test('Close is not a standalone row button, even when the pull request cannot be merged', async ({
    page,
  }) => {
    await mockDashboard(page, makePR());
    await page.goto('/pull-requests.html');

    const row = page.locator('#pr-rows .row').first();
    // Wait for the row first: absent proves nothing before it has rendered.
    await expect(row.getByRole('button', { name: /^#\d+ / })).toBeVisible();
    await expect(
      row.getByRole('button', { name: 'Close pull request', exact: true }),
    ).toHaveCount(0);
  });

  test('a pull request that cannot be merged still offers Close in its dialog', async ({
    page,
  }) => {
    await mockDashboard(page, makePR());
    await page.goto('/pull-requests.html');

    const row = page.locator('#pr-rows .row').first();
    const { dialog } = await openCloseInDialog(row);
    await expect(await closeMenuItem(dialog)).toBeVisible();
  });

  // #5886 criterion 3: on a row whose primary is Close (nothing to merge) the
  // destructive action confirms in the row, not only in the pop-up.
  test.describe('Close on a row with nothing to merge', () => {
    const empty = () => makePR({ mergeStatus: 'mergeable', empty: true });
    const rowClose = (row: Locator) =>
      row.getByRole('button', { name: 'Close pull request', exact: true });
    const rowConfirm = (row: Locator) =>
      row.getByRole('button', { name: 'Confirm close pull request?' });

    test('pressing it asks in the row and sends nothing until confirmed', async ({
      page,
    }) => {
      await mockDashboard(page, empty());
      const calls: unknown[] = [];
      await page.route('**/api/v1/pull-requests/close', (route: Route) => {
        calls.push(route.request().postDataJSON());
        return route.fulfill({ status: 204 });
      });
      await page.goto('/pull-requests.html');
      const row = page.locator('#pr-rows .row').first();

      await rowClose(row).click();
      await expect(rowConfirm(row)).toBeVisible();
      await expect(rowConfirm(row)).toBeFocused();
      await expect(row.getByRole('button', { name: 'Cancel' })).toBeVisible();
      expect(calls).toHaveLength(0);

      await row.getByRole('button', { name: 'Cancel' }).click();
      await expect(rowClose(row)).toBeVisible();
      expect(calls).toHaveLength(0);

      await rowClose(row).click();
      // Past the double-click guard on the confirm button.
      await waitOutConfirmGuard(page);
      await rowConfirm(row).click();
      await expect.poll(() => calls.length).toBe(1);
    });

    test('the confirm on the row has no axe-core violations', async ({
      page,
    }) => {
      await page.emulateMedia({ reducedMotion: 'reduce' });
      await mockDashboard(page, empty());
      await page.goto('/pull-requests.html');
      const row = page.locator('#pr-rows .row').first();
      await rowClose(row).click();
      await expect(rowConfirm(row)).toBeVisible();
      const results = await new AxeBuilder({ page })
        .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
        .analyze();
      expect(results.violations).toEqual([]);
    });
  });

  test('the state pill and its open menu have no axe-core violations', async ({
    page,
  }) => {
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await mockDashboard(page, makePR());
    await page.goto('/pull-requests.html');

    const row = page.locator('#pr-rows .row').first();
    const { dialog } = await openCloseInDialog(row);
    await expect(await closeMenuItem(dialog)).toBeVisible();

    for (const width of [1280, 390]) {
      await page.setViewportSize({ width, height: 800 });
      const results = await new AxeBuilder({ page })
        .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
        .analyze();
      expect(results.violations).toEqual([]);
    }
  });

  // The compose state is its own screen in the dialog (a label, a field and
  // two buttons), and no lower layer scans a real page for contrast.
  test('the comment composer has no axe-core violations, light and dark', async ({
    page,
  }) => {
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await mockDashboard(page, makePR());
    await page.goto('/pull-requests.html');

    const row = page.locator('#pr-rows .row').first();
    const { dialog } = await openCloseInDialog(row);
    await dialog.locator('#details-state-pill').click();
    await dialog
      .getByRole('menuitem', { name: 'Close with a comment' })
      .click();
    await expect(dialog.getByRole('textbox')).toBeFocused();

    for (const width of [1280, 390]) {
      await page.setViewportSize({ width, height: 800 });
      for (const scheme of ['light', 'dark'] as const) {
        await page.emulateMedia({
          colorScheme: scheme,
          reducedMotion: 'reduce',
        });
        const results = await new AxeBuilder({ page })
          .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
          .analyze();
        expect(results.violations).toEqual([]);
      }
    }
  });

  // Escape ends the comment box, not the whole pop-up, so the text typed so
  // far is not lost with it (#7278).
  test('Escape in the comment box closes the box, keeps the pop-up and returns focus to the pill', async ({
    page,
  }) => {
    await mockDashboard(page, makePR());
    await page.goto('/pull-requests.html');

    const row = page.locator('#pr-rows .row').first();
    const { dialog } = await openCloseInDialog(row);
    await dialog.locator('#details-state-pill').click();
    await dialog
      .getByRole('menuitem', { name: 'Close with a comment' })
      .click();
    await expect(dialog.getByRole('textbox')).toBeFocused();

    await page.keyboard.press('Escape');

    await expect(dialog.getByRole('textbox')).toHaveCount(0);
    await expect(dialog).toBeVisible();
    await expect(dialog.locator('#details-state-pill')).toBeFocused();
  });

  test('confirming calls the close API with forge/fullName/number and refreshes the board', async ({
    page,
  }) => {
    const pr = makePR();
    await mockDashboard(page, pr);
    let requestBody: unknown;
    await page.route('**/api/v1/pull-requests/close', (route: Route) => {
      requestBody = route.request().postDataJSON();
      return route.fulfill({ status: 204 });
    });
    await page.route('**/api/v1/dashboard/refresh', (route: Route) =>
      route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify(fullDashboard([])),
      }),
    );
    await page.goto('/pull-requests.html');

    const row = page.locator('#pr-rows .row').first();
    const { dialog } = await openCloseInDialog(row);
    await closeFromPill(dialog);
    // The modal covers the row, so close it before asserting the row left.
    await closeActionsDialog(dialog);

    await expect(page.locator('#pr-rows .row')).toHaveCount(0);
    expect(requestBody).toEqual({
      forge: 'github',
      fullName: 'alrayyes/forge-dashboard',
      number: 42,
    });
  });

  // #3130: the close is confirmed by the 204, so the row leaves then. It must
  // not wait for the refresh that follows, which asks every forge again.
  test('the row leaves as soon as the close is accepted, without waiting for the refresh', async ({
    page,
  }) => {
    await mockDashboard(page, makePR());
    let closed = false;
    await page.route('**/api/v1/pull-requests/close', (route: Route) => {
      closed = true;
      return route.fulfill({ status: 204 });
    });
    await page.route('**/api/v1/dashboard/refresh', async (route: Route) => {
      if (!closed) return route.fallback();
      await new Promise((resolve) => setTimeout(resolve, 8000));
      return route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify(fullDashboard([])),
      });
    });
    await page.goto('/pull-requests.html');

    const row = page.locator('#pr-rows .row').first();
    const { dialog } = await openCloseInDialog(row);
    await closeFromPill(dialog);
    await closeActionsDialog(dialog);

    await expect(page.locator('#pr-rows .row')).toHaveCount(0, {
      timeout: 2000,
    });
  });

  test('shows an in-progress status while closing, then a success status', async ({
    page,
  }) => {
    const pr = makePR();
    await mockDashboard(page, pr);
    await page.route('**/api/v1/pull-requests/close', async (route: Route) => {
      await new Promise((resolve) => setTimeout(resolve, 200));
      return route.fulfill({ status: 204 });
    });
    await page.route('**/api/v1/dashboard/refresh', (route: Route) =>
      route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify(fullDashboard([])),
      }),
    );
    await page.goto('/pull-requests.html');

    const row = page.locator('#pr-rows .row').first();
    const { dialog } = await openCloseInDialog(row);
    await closeFromPill(dialog);

    await expect(row.locator('.wait-chip-label')).toHaveText('Closing');
    const toast = page.locator('#feedback-toasts .feedback-toast').first();
    await expect(toast).toContainText('alrayyes/forge-dashboard#42');
    await expect(toast).toContainText('Closed.');
  });

  // Regression coverage for #501's own fix: the forge's real rejection
  // reason (not a bare status code) must reach this error banner.
  test("a rejected close shows the forge's own reason, and returns to a re-clickable Close button", async ({
    page,
  }) => {
    await mockDashboard(page, makePR());
    await page.route('**/api/v1/pull-requests/close', (route: Route) =>
      route.fulfill({
        status: 409,
        contentType: 'application/json',
        body: JSON.stringify(
          actionError({
            error: 'github: PATCH .../pulls/42: pull request already merged',
            message: 'pull request already merged',
          }),
        ),
      }),
    );
    await page.goto('/pull-requests.html');

    const row = page.locator('#pr-rows .row').first();
    const { dialog } = await openCloseInDialog(row);
    await closeFromPill(dialog);

    await expect(page.locator('#feedback-toasts')).toContainText(
      'pull request already merged',
    );
    await expect(row.locator('.row-feedback')).toContainText(
      'pull request already merged',
    );
    await expect(page.locator('#error-banner')).toHaveCount(0);
    const again = await closeMenuItem(dialog);
    await expect(again).toBeVisible();
    await expect(again).toBeEnabled();
  });

  // A refused Close locks its button, but the button lives in the dialog. The
  // row says so itself, in words, so nobody opens every dialog to find out.
  test('a refused Close still says so on the row after the dialog is closed', async ({
    page,
  }) => {
    await mockDashboard(page, makePR());
    await page.route('**/api/v1/pull-requests/close', (route: Route) =>
      route.fulfill({
        status: 403,
        contentType: 'application/json',
        body: JSON.stringify({
          error: 'github: 403 Resource not accessible by integration',
          code: 'permission',
          message: "This token can't close pull requests on this repository.",
        }),
      }),
    );
    await page.goto('/pull-requests.html');

    const row = page.locator('#pr-rows .row').first();
    const { dialog } = await openCloseInDialog(row);
    // Nothing locked, nothing said, before any refusal.
    await expect(row.locator('.row-lock-cue')).toHaveCount(0);
    await closeFromPill(dialog);
    // The refused Close has no menu item: its reason is a note in the body.
    await expect(dialog.locator('.details-lock-note')).toContainText(
      'Close pull request is locked',
    );
    await closeActionsDialog(dialog);

    const cue = row.locator('.row-lock-cue');
    await expect(cue).toBeVisible();
    await expect(cue).toHaveText(/^Close locked/);
    // The reason is read with the cue, not only hovered.
    await expect(cue).toContainText("This token can't close pull requests");
    // One cue, and no second Close control on the row.
    await expect(page.locator('#pr-rows .row .row-lock-cue')).toHaveCount(1);
    await expect(
      row.getByRole('button', { name: 'Close pull request', exact: true }),
    ).toHaveCount(0);
  });

  test('dismissing the failure line lifts the Close lock and its cue', async ({
    page,
  }) => {
    await mockDashboard(page, makePR());
    await page.route('**/api/v1/pull-requests/close', (route: Route) =>
      route.fulfill({
        status: 403,
        contentType: 'application/json',
        body: JSON.stringify({
          error: 'github: 403 Resource not accessible by integration',
          code: 'permission',
          message: "This token can't close pull requests on this repository.",
        }),
      }),
    );
    await page.goto('/pull-requests.html');

    const row = page.locator('#pr-rows .row').first();
    const { dialog } = await openCloseInDialog(row);
    await closeFromPill(dialog);
    await closeActionsDialog(dialog);
    await expect(row.locator('.row-lock-cue')).toBeVisible();

    await dismissToasts(page);
    await row.getByRole('button', { name: /^Dismiss failure/ }).click();
    await expect(row.locator('.row-lock-cue')).toHaveCount(0);
    const reopened = await openCloseInDialog(row);
    await expect(await closeMenuItem(reopened.dialog)).toBeVisible();
  });

  test('the Close lock cue (rate limited) is words, passes axe, and holds at a phone width', async ({
    page,
  }) => {
    for (const scheme of ['light', 'dark'] as const) {
      await page.emulateMedia({ colorScheme: scheme });
      await mockDashboard(page, makePR());
      await page.route('**/api/v1/pull-requests/close', (route: Route) =>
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
      await page.goto('/pull-requests.html');
      const row = page.locator('#pr-rows .row').first();
      const { dialog } = await openCloseInDialog(row);
      await closeFromPill(dialog);
      await closeActionsDialog(dialog);
      const cue = row.locator('.row-lock-cue');
      await expect(cue).toBeVisible();

      for (const width of [1280, 390]) {
        await page.setViewportSize({ width, height: 800 });
        await expect(cue).toBeVisible();
        const box = await cue.boundingBox();
        expect(box?.width ?? 0).toBeGreaterThan(0);
        const scroll = await page.evaluate(
          () =>
            document.documentElement.scrollWidth -
            document.documentElement.clientWidth,
        );
        expect(scroll).toBeLessThanOrEqual(0);
        const results = await new AxeBuilder({ page })
          .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
          .analyze();
        expect(results.violations).toEqual([]);
      }
    }
  });

  test('the permission Close lock cue says why and passes axe, light and dark', async ({
    page,
  }) => {
    await page.route('**/api/v1/pull-requests/close', (route: Route) =>
      route.fulfill({
        status: 403,
        contentType: 'application/json',
        body: JSON.stringify({
          error: 'github: 403 Resource not accessible by integration',
          code: 'permission',
          message: "This token can't close pull requests on this repository.",
        }),
      }),
    );
    await mockDashboard(page, makePR());
    await page.goto('/pull-requests.html');
    const row = page.locator('#pr-rows .row').first();
    const { dialog } = await openCloseInDialog(row);
    await closeFromPill(dialog);
    await closeActionsDialog(dialog);
    const cue = row.locator('.row-lock-cue');
    await expect(cue).toContainText("This token can't close pull requests");

    // The dialog has no hover bubble to carry the reason, so it prints it in a
    // note at the top, beside the locked Close's name.
    const again = await openActionsDialog(row);
    await expect(again.locator('.details-lock-note')).toContainText(
      "This token can't close pull requests on this repository.",
    );
    await closeActionsDialog(again);
    for (const scheme of ['light', 'dark'] as const) {
      await page.emulateMedia({ colorScheme: scheme });
      await expect(cue).toBeVisible();
      const results = await new AxeBuilder({ page })
        .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
        .analyze();
      expect(results.violations).toEqual([]);
    }
  });

  test('a Close that succeeded or was never tried has no lock cue', async ({
    page,
  }) => {
    const pr = makePR();
    let closed = false;
    await page.route('**/api/v1/dashboard*', (route: Route) =>
      route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify(fullDashboard(closed ? [] : [pr])),
      }),
    );
    await page.route('**/api/v1/pull-requests/close', (route: Route) => {
      closed = true;
      return route.fulfill({ status: 204 });
    });
    await page.route('**/api/v1/dashboard/refresh', (route: Route) =>
      route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify(fullDashboard([])),
      }),
    );
    await page.goto('/pull-requests.html');
    const row = page.locator('#pr-rows .row').first();
    await expect(row.getByRole('button', { name: /^#\d+ / })).toBeVisible();
    // Never tried.
    await expect(row.locator('.row-lock-cue')).toHaveCount(0);

    // Tried and succeeded: the row is gone, and no cue is left anywhere.
    const { dialog } = await openCloseInDialog(row);
    await closeFromPill(dialog);
    await closeActionsDialog(dialog);
    await expect(page.locator('#pr-rows .row')).toHaveCount(0);
    await expect(page.locator('.row-lock-cue')).toHaveCount(0);
  });

  test('when Close is the row action itself, a lock shows on that one control, with no second cue', async ({
    page,
  }) => {
    await mockDashboard(
      page,
      makePR({
        mergeStatus: 'mergeable',
        empty: true,
        allowedActions: [{ action: 'close', primary: true }],
      }),
    );
    await page.route('**/api/v1/pull-requests/close', (route: Route) =>
      route.fulfill({
        status: 403,
        contentType: 'application/json',
        body: JSON.stringify({
          error: 'github: 403 Resource not accessible by integration',
          code: 'permission',
          message: "This token can't close pull requests on this repository.",
        }),
      }),
    );
    await page.goto('/pull-requests.html');

    const row = page.locator('#pr-rows .row').first();
    const rowClose = row.getByRole('button', {
      name: 'Close pull request',
      exact: true,
    });
    await rowClose.click();
    await row
      .getByRole('button', { name: 'Confirm close pull request?' })
      .click();
    await expect(rowClose).toHaveAttribute('aria-disabled', 'true');
    await expect(rowClose).toHaveCount(1);
    await expect(row.locator('.row-lock-cue')).toHaveCount(0);
  });

  test('a long unbroken reason wraps inside the cue at a phone width', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 390, height: 800 });
    await mockDashboard(page, makePR());
    await page.route('**/api/v1/pull-requests/close', (route: Route) =>
      route.fulfill({
        status: 409,
        contentType: 'application/json',
        body: JSON.stringify({
          error: 'close refused',
          code: 'blocked_by_protection',
          message: `Refused by ${'x'.repeat(200)}`,
        }),
      }),
    );
    await page.goto('/pull-requests.html');
    const row = page.locator('#pr-rows .row').first();
    const { dialog } = await openCloseInDialog(row);
    await closeFromPill(dialog);
    await closeActionsDialog(dialog);
    const cue = row.locator('.row-lock-cue');
    await expect(cue).toContainText('xxxxxxxxxx');
    const scroll = await page.evaluate(
      () =>
        document.documentElement.scrollWidth -
        document.documentElement.clientWidth,
    );
    expect(scroll).toBeLessThanOrEqual(0);
    // The text wraps inside the cue instead of spilling out of it: its own
    // box stays within the cue's and within the screen.
    const cueBox = await cue.boundingBox();
    const reasonBox = await cue.locator('.row-action-note-next').boundingBox();
    expect(reasonBox?.x ?? -1).toBeGreaterThanOrEqual(0);
    expect((reasonBox?.x ?? 0) + (reasonBox?.width ?? 0)).toBeLessThanOrEqual(
      (cueBox?.x ?? 0) + (cueBox?.width ?? 0) + 1,
    );
    expect((reasonBox?.x ?? 0) + (reasonBox?.width ?? 0)).toBeLessThanOrEqual(
      390,
    );
  });
});

// Moved from tests/close-neutral.spec.ts (#5931). Close pull request is an
// outlined danger button with a pull-request-closed glyph, so it can't be taken
// for the dialog's own plain Close (the header X). Only the confirm step carries
// the warning tone. It is a row button only when it is the primary action.
// https://github.com/alrayyes/forge-dashboard/issues/2057
test.describe("Close pull request looks unlike the dialog's own close", () => {
  const TAGS = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'];
  const row = (page: Page) => page.locator('#pr-rows .row').first();
  const closeButton = (page: Page) =>
    row(page).getByRole('button', {
      name: 'Close pull request',
      exact: true,
    });

  async function open(page: Page) {
    await mockDashboard(
      page,
      makePR({ mergeStatus: 'mergeable', empty: true }),
    );
    await page.goto('/pull-requests.html');
    return closeButton(page);
  }

  // What app.html does with the theme cookie, which no mounted page runs.
  const setTheme = (page: Page, theme: string) =>
    page.evaluate(
      (t) => document.documentElement.setAttribute('data-theme', t),
      theme,
    );

  // A design token's resolved colour, read off a probe so the test compares
  // against the page's own palette and not a hard-coded hex.
  const token = (page: Page, name: string) =>
    page.evaluate((n) => {
      const probe = document.createElement('span');
      probe.style.backgroundColor = `var(${n})`;
      document.body.appendChild(probe);
      const colour = getComputedStyle(probe).backgroundColor;
      probe.remove();
      return colour;
    }, name);

  test('it is an outlined danger button, not filled and not green', async ({
    page,
  }) => {
    const close = await open(page);
    await expect(close).not.toHaveClass(/suggested/);
    const critical = await token(page, '--critical');
    await expect(close).toHaveCSS('background-color', 'rgba(0, 0, 0, 0)');
    await expect(close).toHaveCSS('color', critical);
    await expect(close).toHaveCSS('border-top-color', critical);
  });

  test('it carries the pull-request-closed glyph, hidden from assistive tech', async ({
    page,
  }) => {
    const close = await open(page);
    await expect(close.locator('svg[aria-hidden="true"]')).toHaveCount(1);
    await expect(close).toHaveAccessibleName('Close pull request');
  });

  test('with nothing to merge it keeps the same look when it is the primary action', async ({
    page,
  }) => {
    const close = await open(page);
    await expect(close).not.toHaveClass(/suggested/);
    await expect(close).toHaveCSS('background-color', 'rgba(0, 0, 0, 0)');
    await expect(close).toHaveCSS('color', await token(page, '--critical'));
  });

  for (const theme of ['light', 'dark']) {
    test(`its text is at least 4.5:1 on the footer and its target is 44px on a phone, ${theme}`, async ({
      page,
    }) => {
      await setTheme(page, theme);
      await page.setViewportSize({ width: 390, height: 800 });
      const close = await open(page);
      const measure = () =>
        close.evaluate((node) => {
          const parse = (s: string) =>
            (s.match(/[\d.]+/g) ?? []).map(Number) as number[];
          const lum = ([r, g, b]: number[]) => {
            const f = (v: number) => {
              const c = v / 255;
              return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
            };
            return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b);
          };
          let backdrop = [255, 255, 255];
          for (let el = node.parentElement; el; el = el.parentElement) {
            const c = parse(getComputedStyle(el).backgroundColor);
            if (c.length >= 3 && (c[3] ?? 1) === 1) {
              backdrop = c;
              break;
            }
          }
          const [hi, lo] = [
            lum(parse(getComputedStyle(node).color)),
            lum(backdrop),
          ].sort((x, y) => y - x);
          return {
            ratio: (hi + 0.05) / (lo + 0.05),
            height: node.getBoundingClientRect().height,
          };
        });
      await expect
        .poll(async () => {
          const { ratio, height } = await measure();
          return { readable: ratio >= 4.5, tallEnough: height >= 44 };
        })
        .toEqual({ readable: true, tallEnough: true });
    });
  }

  test('the button and its confirm name the object, and the confirm carries the warning tone', async ({
    page,
  }) => {
    const close = await open(page);
    await expect(close).toHaveText('Close pull request');
    await expect(close).toHaveAccessibleName('Close pull request');

    await close.click();
    const confirm = row(page).getByRole('button', {
      name: 'Confirm close pull request?',
    });
    await expect(confirm).toBeVisible();
    await expect(confirm).toHaveCSS(
      'background-color',
      await token(page, '--warning-bg'),
    );
    await expect(
      row(page).getByRole('button', { name: 'Cancel' }),
    ).toBeVisible();
  });

  test('has no axe-core violations with Close and its confirm showing, light and dark', async ({
    page,
  }) => {
    await page.emulateMedia({ reducedMotion: 'reduce' });
    for (const theme of ['light', 'dark']) {
      await test.step(theme, async () => {
        await setTheme(page, theme);
        const close = await open(page);
        await expect(close).toBeVisible();
        expect(
          (await new AxeBuilder({ page }).withTags(TAGS).analyze()).violations,
        ).toEqual([]);
        await close.click();
        await expect(
          row(page).getByRole('button', {
            name: 'Confirm close pull request?',
          }),
        ).toBeVisible();
        expect(
          (await new AxeBuilder({ page }).withTags(TAGS).analyze()).violations,
        ).toEqual([]);
      });
    }
  });
});
