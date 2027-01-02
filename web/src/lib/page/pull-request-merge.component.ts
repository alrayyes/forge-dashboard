import capabilities from '../../../../tests/generated/forge-capabilities.json';
import { rateLimit } from '../../../../tests/rate-limit-mock';
import { dashboardBody, details } from '../data/pull-request-merge-fixtures';
import {
  AxeBuilder,
  expect,
  type Locator,
  openActionsDialog,
  type Page,
  test,
} from './pipeline-run-output-harness';

// The row's Merge button: confirming, refusals that lock it, and when it isn't
// drawn at all. Moved from tests/pull-request-merge.spec.ts (#5931): the pull
// request page only reads a stand-in /api/v1/dashboard and posts the request.
// The whole merge journey stays there.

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
  [key: string]: unknown;
}

type MockForge = ReturnType<typeof forgeHealth>;

// `forge-health-helper` imports Playwright, so the entry is built here.
const forgeHealth = (
  forge: 'github',
  over: {
    reachable?: boolean;
    repoCount?: number;
    restBudget?: ReturnType<typeof rateLimit>;
  } = {},
) => {
  const { restBudget, ...rest } = over;
  return {
    forge,
    reachable: true,
    repoCount: 1,
    capabilities: { ...capabilities.forges[forge] },
    ...rest,
    ...(restBudget && { rateLimits: [{ name: 'rest', ...restBudget }] }),
  };
};

// `forge-health-helper` and `actions-dialog-helper` import Playwright: the parts
// used here.
async function openForgeStatus(page: Page) {
  await page.locator('.live-status-button').click();
  const dialog = page.getByRole('dialog', { name: 'Forge status' });
  await expect(dialog).toBeVisible();
  return dialog;
}

const actionsFooter = (dialog: Locator) => dialog.locator('.details-footer');

function makePR(overrides?: Partial<MockPR>): MockPR {
  return {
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
    mergeStatus: 'mergeable',
    ...overrides,
  };
}

function mockDashboard(page: Page, pr?: MockPR) {
  return page.route('**/api/v1/dashboard*', (route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify(
        dashboardBody({
          generatedAt: new Date().toISOString(),
          forges: [forgeHealth('github')],
          pullRequests: pr ? [pr] : [],
          issues: [],
        }),
      ),
    }),
  );
}

// mockDashboardCustom, unlike mockDashboard above, takes its own forges
// array and a real list of pull requests — for the proactive-lock tests,
// which need to control ForgeHealth directly and (for the forge-wide
// permission-lock test) more than one row.
function mockDashboardCustom(page: Page, forges: MockForge[], prs: MockPR[]) {
  return page.route('**/api/v1/dashboard*', (route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify(
        dashboardBody({
          generatedAt: new Date().toISOString(),
          forges,
          pullRequests: prs,
          issues: [],
        }),
      ),
    }),
  );
}

const mergeButton = (row: Locator) =>
  row.getByRole('button', { name: 'Merge', exact: true });

test.describe('pull request merge button', () => {
  // #6431
  test('a merged row leaves before the re-read answers', async ({ page }) => {
    await mockDashboard(page, makePR());
    await page.route('**/api/v1/dashboard/refresh', () => {});
    await page.route('**/api/v1/pull-requests/merge', (route) =>
      route.fulfill({ status: 204 }),
    );
    await page.goto('/pull-requests.html');
    const row = page.locator('#pr-rows .row');

    await mergeButton(row).click();
    await row.getByRole('button', { name: 'Confirm merge?' }).click();

    await expect(row).toHaveCount(0);
  });

  test('a mergeable pull request shows a Merge button', async ({ page }) => {
    await mockDashboard(page, makePR({ mergeStatus: 'mergeable' }));
    await page.goto('/pull-requests.html');

    const row = page.locator('#pr-rows .row').first();
    await expect(row.getByRole('button', { name: 'Merge' })).toBeVisible();
  });

  // A Merge that can't be clicked yet for a reason a person can act on stays
  // on the row, locked, with its reason; a plain wait on CI is one line of text. Which
  // states lock it, and the words for each, are the server's and
  // are pinned in Go (TestAllowedActions_BlockedMergeReasonPerState); how a
  // locked Merge renders is web/src/lib/page/dashboard-merge-states.component.ts.
  test('the Merge button unlocks once CI resolves, without a page reload', async ({
    page,
  }) => {
    await mockDashboard(
      page,
      makePR({ mergeStatus: 'mergeable', ci: 'pending' }),
    );
    await page.goto('/pull-requests.html');

    const row = page.locator('#pr-rows .row').first();
    // Only waiting on CI: the pill says it, with no chip and no Merge button
    // (#4528, #4663, #5886).
    await expect(row.locator('.ci-pill')).toContainText('Running');
    await expect(row.getByText('Waiting for CI')).toHaveCount(0);
    await expect(
      row.getByRole('button', { name: 'Merge', exact: true }),
    ).toHaveCount(0);

    await page.route('**/api/v1/dashboard/refresh', (route) =>
      route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify(
          dashboardBody({
            generatedAt: new Date().toISOString(),
            forges: [forgeHealth('github')],
            pullRequests: [makePR({ mergeStatus: 'mergeable', ci: 'success' })],
            issues: [],
          }),
        ),
      }),
    );
    await page.click('#force-refresh-button');

    const unlocked = row.getByRole('button', { name: 'Merge', exact: true });
    await expect(unlocked).toBeEnabled();
    await expect(unlocked).not.toHaveAttribute('aria-disabled', 'true');
    await expect(row).not.toContainText(/waiting for ci|merge after ci/i);
  });

  // #4975: failing CI offers no Merge on any surface, whatever else is true.
  for (const [name, overrides] of [
    ['a mergeable pull request', { mergeStatus: 'mergeable' }],
    ['a draft', { draft: true, mergeStatus: 'mergeable' }],
    ['a conflicting pull request', { mergeStatus: 'conflicting' }],
  ] as const) {
    test(`${name} whose CI failed offers no Merge, on the row or in the pop-up`, async ({
      page,
    }) => {
      await mockDashboard(page, makePR({ ...overrides, ci: 'failure' }));
      await page.goto('/pull-requests.html');

      await expect(page.locator('#pr-rows .row')).toHaveCount(1);

      const row = page.locator('#pr-rows .row').first();
      await expect(row.getByRole('button', { name: 'Merge' })).toHaveCount(0);
      const footer = actionsFooter(await openActionsDialog(row));
      await expect(
        footer.getByRole('button', { name: 'Merge', exact: true }),
      ).toHaveCount(0);
    });
  }

  // #543: a mergeable pull request whose diff against its base is already
  // empty (content landed some other way) used to show a fully clickable Merge
  // button that quietly did nothing. #1375: nothing can unlock it, so it has
  // no Merge at all, only Close, and the status area says why.
  test('an empty pull request has no Merge, and says why in its status area', async ({
    page,
  }) => {
    await mockDashboard(
      page,
      makePR({ mergeStatus: 'mergeable', empty: true }),
    );
    await page.goto('/pull-requests.html');

    const row = page.locator('#pr-rows .row').first();
    await expect(row.locator('.status-area')).toContainText(
      'Nothing left to merge',
    );
    await expect(
      row.getByRole('button', { name: 'Merge', exact: true }),
    ).toHaveCount(0);
  });

  test('clicking Merge arms a confirm step instead of merging immediately', async ({
    page,
  }) => {
    await mockDashboard(page, makePR());
    let mergeCalled = false;
    await page.route('**/api/v1/pull-requests/merge', (route) => {
      mergeCalled = true;
      return route.fulfill({ status: 204 });
    });
    await page.goto('/pull-requests.html');

    const row = page.locator('#pr-rows .row').first();
    await row.getByRole('button', { name: 'Merge' }).click();

    await expect(
      row.getByRole('button', { name: 'Confirm merge?' }),
    ).toBeVisible();
    await expect(row.getByRole('button', { name: 'Cancel' })).toBeVisible();
    expect(mergeCalled).toBe(false);
  });

  // Regression test for a real bug report: a click on "Merge" read as
  // doing nothing at all, because the confirm-step swap had nothing
  // drawing the eye to it.
  test('clicking Merge moves keyboard focus to the new Confirm merge button', async ({
    page,
  }) => {
    await mockDashboard(page, makePR());
    await page.goto('/pull-requests.html');

    const row = page.locator('#pr-rows .row').first();
    await row.getByRole('button', { name: 'Merge' }).click();

    await expect(
      row.getByRole('button', { name: 'Confirm merge?' }),
    ).toBeFocused();
  });

  // Reported live against alrayyes/backup-git-repos#212: clicking Merge
  // then Confirm merge? did nothing. Root cause: aggregator.go sorts
  // pullRequests by UpdatedAt descending, and every live update (the
  // 30s poll, or an SSE push) rebuilds the whole board from that fresh
  // order via applySnapshot -> prBoard.setItems. Any other tracked pull
  // request updating in that window reshuffles the list out from under
  // a row that's already armed for its second click, so the confirm
  // click lands on whatever's now in that row's old position instead of
  // the button itself.
  //
  // #764: the snapshot is now delivered by the background poll, not the
  // Refresh now button, since clicking anywhere else, Refresh now included,
  // disarms the confirm on purpose. Focus is kept in the group from the
  // keyboard, which also pauses the 8 second countdown.
  test('a pull request being confirmed for merge stays in place even if a live refresh reorders the board', async ({
    page,
  }) => {
    await page.clock.install();
    const target = makePR({ number: 42, repo: 'alrayyes/backup-git-repos' });
    await mockDashboard(page, target);
    await page.goto('/pull-requests.html');

    const row = page.locator('#pr-rows .row').first();
    await mergeButton(row).focus();
    await page.keyboard.press('Enter');
    await expect(
      row.getByRole('button', { name: 'Confirm merge?' }),
    ).toBeVisible();

    // A live refresh lands mid-confirmation carrying a second, more
    // recently updated pull request — the exact shape that pushes the
    // one being confirmed out of first place once the board re-sorts.
    const newer = makePR({
      number: 99,
      repo: 'alrayyes/other-repo',
      updatedAt: new Date().toISOString(),
    });
    await page.route('**/api/v1/dashboard*', (route) =>
      route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify(
          dashboardBody({
            generatedAt: new Date().toISOString(),
            forges: [forgeHealth('github', { repoCount: 2 })],
            pullRequests: [newer, target],
            issues: [],
          }),
        ),
      }),
    );
    await page.clock.fastForward(31_000);

    // The board stays frozen at the pre-refresh state while the row is
    // mid-interaction — the new pull request doesn't even appear yet —
    // rather than reordering out from under the armed click.
    await expect(page.locator('#pr-rows .row')).toHaveCount(1);
    await expect(
      row.getByRole('button', { name: 'Confirm merge?' }),
    ).toBeVisible();

    // Cancelling clears the in-flight state, so the update that was held
    // behind the armed row lands by itself once the pointer, which just
    // clicked Cancel on the list, moves off it.
    await row.getByRole('button', { name: 'Cancel' }).click();
    // Focus left on a control in the list holds it too, so let go of it.
    await page.evaluate(() =>
      (document.activeElement as HTMLElement | null)?.blur(),
    );
    await page.mouse.move(2, 2);
    await expect(page.locator('#pr-rows .row')).toHaveCount(2);
  });

  test('Cancel returns to the plain Merge button without calling the API', async ({
    page,
  }) => {
    await mockDashboard(page, makePR());
    let mergeCalled = false;
    await page.route('**/api/v1/pull-requests/merge', (route) => {
      mergeCalled = true;
      return route.fulfill({ status: 204 });
    });
    await page.goto('/pull-requests.html');

    const row = page.locator('#pr-rows .row').first();
    await row.getByRole('button', { name: 'Merge' }).click();
    await row.getByRole('button', { name: 'Cancel' }).click();

    await expect(row.getByRole('button', { name: 'Merge' })).toBeVisible();
    expect(mergeCalled).toBe(false);
  });

  test('shows an in-progress status while merging, then a success status', async ({
    page,
  }) => {
    const pr = makePR();
    await mockDashboard(page, pr);
    await page.route('**/api/v1/pull-requests/merge', async (route) => {
      // Held open briefly so the in-progress status has a moment to be
      // observed before the success one replaces it.
      await new Promise((resolve) => setTimeout(resolve, 200));
      return route.fulfill({ status: 204 });
    });
    await page.route('**/api/v1/dashboard/refresh', (route) =>
      route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify(
          dashboardBody({
            generatedAt: new Date().toISOString(),
            forges: [forgeHealth('github')],
            pullRequests: [],
            issues: [],
          }),
        ),
      }),
    );
    await page.goto('/pull-requests.html');

    const row = page.locator('#pr-rows .row').first();
    await row.getByRole('button', { name: 'Merge' }).click();
    await row.getByRole('button', { name: 'Confirm merge?' }).click();

    // The row says what is happening, and a toast reports the result.
    await expect(row.locator('.wait-chip-label')).toHaveText('Merging');
    await expect(page.locator('#feedback-live')).toHaveAttribute(
      'aria-live',
      'polite',
    );
    const toast = page.locator('#feedback-toasts .feedback-toast').first();
    await expect(toast).toContainText('alrayyes/forge-dashboard#42');
    await expect(toast).toContainText('Merged.');
  });

  test('a raw network failure whose refresh confirms the merge went through reports success, not a false failure', async ({
    page,
  }) => {
    // The exact shape reported live: forge-dashboard's own backend can
    // restart mid-request (a redeploy the merge itself can trigger) and
    // the browser never gets a response at all — a TypeError with no
    // HTTP status, ambiguous about whether the merge actually landed.
    // Verified against a fresh refresh rather than trusted at face value.
    const pr = makePR();
    await mockDashboard(page, pr);
    await page.route('**/api/v1/pull-requests/merge', (route) => route.abort());
    await page.route('**/api/v1/dashboard/refresh', (route) =>
      route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify(
          dashboardBody({
            generatedAt: new Date().toISOString(),
            forges: [forgeHealth('github')],
            pullRequests: [],
            issues: [],
          }),
        ),
      }),
    );
    await page.goto('/pull-requests.html');

    const row = page.locator('#pr-rows .row').first();
    await row.getByRole('button', { name: 'Merge' }).click();
    await row.getByRole('button', { name: 'Confirm merge?' }).click();

    await expect(page.locator('#pr-rows .row')).toHaveCount(0);
    await expect(page.locator('#error-banner')).toHaveCount(0);
    await expect(page.locator('#feedback-toasts')).toContainText(
      'alrayyes/forge-dashboard#42',
    );
    await expect(page.locator('#feedback-toasts')).toContainText('Merged.');
  });

  test('a raw network failure whose refresh shows the pull request still there reports the real failure', async ({
    page,
  }) => {
    const pr = makePR();
    await mockDashboard(page, pr);
    await page.route('**/api/v1/pull-requests/merge', (route) => route.abort());
    await page.route('**/api/v1/dashboard/refresh', (route) =>
      route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify(
          dashboardBody({
            generatedAt: new Date().toISOString(),
            forges: [forgeHealth('github')],
            pullRequests: [pr],
            issues: [],
          }),
        ),
      }),
    );
    await page.goto('/pull-requests.html');

    const row = page.locator('#pr-rows .row').first();
    await row.getByRole('button', { name: 'Merge' }).click();
    await row.getByRole('button', { name: 'Confirm merge?' }).click();

    await expect(page.locator('#feedback-toasts')).toContainText(
      "Couldn't merge",
    );
    await expect(page.locator('#feedback-toasts')).toContainText(
      'alrayyes/forge-dashboard#42',
    );
    await expect(page.locator('#pr-rows .row')).toHaveCount(1);
    await expect(row.getByRole('button', { name: 'Merge' })).toBeVisible();
  });

  test('a permission-denied failure locks the button with no Retry and points to Settings', async ({
    page,
  }) => {
    await mockDashboard(page, makePR());
    await page.route('**/api/v1/pull-requests/merge', (route) =>
      route.fulfill({
        status: 403,
        contentType: 'application/json',
        body: JSON.stringify({
          error: 'github: PUT .../merge: Forbidden',
          code: 'permission',
          message:
            'Missing permission — reconnect the account or check the App permissions in Settings.',
        }),
      }),
    );
    await page.goto('/pull-requests.html');

    const row = page.locator('#pr-rows .row').first();
    await row.getByRole('button', { name: 'Merge' }).click();
    await row.getByRole('button', { name: 'Confirm merge?' }).click();

    // The 403 also proactively locks Close for this forge (write
    // permission is account-wide), and neither offers a Retry.
    const button = row.getByRole('button', { name: 'Merge', exact: true });
    await expect(button).toHaveAttribute('aria-disabled', 'true');
    await expect(row.getByRole('button', { name: 'Retry' })).toHaveCount(0);
    await expect(button).toHaveAccessibleDescription(
      /App permissions in Settings/,
    );
  });

  test('a not-mergeable (409) failure locks the button with a refresh-and-recheck reason', async ({
    page,
  }) => {
    await mockDashboard(page, makePR());
    await page.route('**/api/v1/pull-requests/merge', (route) =>
      route.fulfill({
        status: 409,
        contentType: 'application/json',
        body: JSON.stringify({
          error: 'github: PUT .../merge: Pull Request is not mergeable',
          code: 'not_mergeable',
          message: 'No longer mergeable. Refresh to see the current state.',
        }),
      }),
    );
    await page.goto('/pull-requests.html');

    const row = page.locator('#pr-rows .row').first();
    await row.getByRole('button', { name: 'Merge' }).click();
    await row.getByRole('button', { name: 'Confirm merge?' }).click();

    const button = row.getByRole('button', { name: 'Retry' });
    await expect(button).toBeVisible();
    await expect(row).toContainText(/no longer mergeable/i);
  });

  test('a 409 caused by a disallowed merge method shows the real forge message, not a generic "no longer mergeable" guess', async ({
    page,
  }) => {
    // Real bug: GitHub's merge endpoint uses the same 409 for two
    // different causes (a PR that's genuinely not mergeable, and a merge
    // method the repo doesn't allow — #349) — the old hardcoded "no
    // longer mergeable" text was simply wrong for this one.
    await mockDashboard(page, makePR());
    await page.route('**/api/v1/pull-requests/merge', (route) =>
      route.fulfill({
        status: 409,
        contentType: 'application/json',
        body: JSON.stringify({
          error:
            'github: PUT .../merge: Merge commits are not allowed on this repository.',
          code: 'not_mergeable',
          message: 'Merge commits are not allowed on this repository.',
        }),
      }),
    );
    await page.goto('/pull-requests.html');

    const row = page.locator('#pr-rows .row').first();
    await row.getByRole('button', { name: 'Merge' }).click();
    await row.getByRole('button', { name: 'Confirm merge?' }).click();

    await expect(row.getByRole('button', { name: 'Retry' })).toBeVisible();
    await expect(row).toContainText(
      'Merge commits are not allowed on this repository.',
    );
    await expect(row).not.toContainText(/no longer mergeable/i);
  });

  test('clicking Retry re-fetches the dashboard, and a stale lock clears once the fresh data no longer justifies it', async ({
    page,
  }) => {
    // The actual bug (#351): mergeState used to latch 'locked' forever —
    // only a full page reload cleared it, even after a real refresh
    // brought back data that no longer justified the lock. This is the
    // regression test for the fix, not just for the Retry button's own
    // (a 409 here: a rate limit no longer offers Retry, #732)
    // click wiring.
    const pr = makePR();
    await mockDashboard(page, pr);
    await page.route('**/api/v1/pull-requests/merge', (route) =>
      route.fulfill({
        status: 409,
        contentType: 'application/json',
        body: JSON.stringify({
          error: 'github: PUT .../merge: Pull Request is not mergeable',
          code: 'not_mergeable',
          message: 'No longer mergeable. Refresh to see the current state.',
        }),
      }),
    );
    await page.goto('/pull-requests.html');

    const row = page.locator('#pr-rows .row').first();
    await row.getByRole('button', { name: 'Merge' }).click();
    await row.getByRole('button', { name: 'Confirm merge?' }).click();
    await expect(row.getByRole('button', { name: 'Retry' })).toBeVisible();

    let refreshCalled = false;
    await page.route('**/api/v1/dashboard/refresh', (route) => {
      refreshCalled = true;
      return route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify(
          dashboardBody({
            generatedAt: new Date().toISOString(),
            forges: [forgeHealth('github')],
            pullRequests: [pr],
            issues: [],
          }),
        ),
      });
    });

    await row.getByRole('button', { name: 'Retry' }).click();

    expect(refreshCalled).toBe(true);
    await expect(row.getByRole('button', { name: 'Merge' })).toBeVisible();
    await expect(row.getByRole('button', { name: 'Retry' })).toHaveCount(0);
  });

  test('a locked Merge button is reachable by keyboard and has no axe-core violations', async ({
    page,
  }) => {
    await mockDashboard(page, makePR());
    await page.route('**/api/v1/pull-requests/merge', (route) =>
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
    await row.getByRole('button', { name: 'Merge' }).click();
    await row.getByRole('button', { name: 'Confirm merge?' }).click();

    const button = row.getByRole('button', { name: 'Merge', exact: true });
    await expect(button).toHaveAttribute('aria-disabled', 'true');
    await button.focus();
    await expect(button).toBeFocused();

    const results = await new AxeBuilder({ page })
      .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
      .analyze();
    expect(results.violations).toEqual([]);
  });

  test('has no axe-core violations with a toast showing', async ({ page }) => {
    await mockDashboard(page, makePR());
    await page.route('**/api/v1/pull-requests/merge', async (route) => {
      await new Promise((resolve) => setTimeout(resolve, 200));
      return route.fulfill({ status: 204 });
    });
    await page.route('**/api/v1/dashboard/refresh', (route) =>
      route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify(
          dashboardBody({
            generatedAt: new Date().toISOString(),
            forges: [forgeHealth('github')],
            pullRequests: [],
            issues: [],
          }),
        ),
      }),
    );
    await page.goto('/pull-requests.html');

    const row = page.locator('#pr-rows .row').first();
    await row.getByRole('button', { name: 'Merge' }).click();
    await row.getByRole('button', { name: 'Confirm merge?' }).click();
    await expect(
      page.locator('#feedback-toasts .feedback-toast').first(),
    ).toBeVisible();

    const results = await new AxeBuilder({ page })
      .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
      .analyze();
    expect(results.violations).toEqual([]);
  });

  test.describe('proactive locking, before any click', () => {
    test('a mergeable PR on an unreachable forge draws no Merge button, Retry or pointer to a status line, and the live region says why (#1199)', async ({
      page,
    }) => {
      await mockDashboardCustom(
        page,
        [forgeHealth('github', { reachable: false, repoCount: 0 })],
        [makePR()],
      );
      await page.goto('/pull-requests.html');

      const row = page.locator('#pr-rows .row').first();
      await expect(row.getByText('A pull request')).toBeVisible();
      await expect(
        row.getByRole('button', { name: 'Merge', exact: true }),
      ).toHaveCount(0);
      await expect(row.getByRole('button', { name: 'Retry' })).toHaveCount(0);
      await expect(row).not.toContainText('See the forge status above.');
      await expect(page.locator('#forge-health-live')).toContainText(
        'GitHub unreachable',
      );
    });

    test('a behind PR on an unreachable forge draws no action, and the status details hold the one Retry (#516, #609, #1199)', async ({
      page,
    }) => {
      await mockDashboardCustom(
        page,
        [forgeHealth('github', { reachable: false, repoCount: 0 })],
        [makePR({ behind: true })],
      );
      await page.goto('/pull-requests.html');

      await expect(page.locator('#pr-rows .row')).toHaveCount(1);

      const row = page.locator('#pr-rows .row').first();
      await expect(row.getByRole('button', { name: 'Retry' })).toHaveCount(0);
      await expect(row.locator('.info')).toHaveCount(0);
      const dialog = await openForgeStatus(page);
      await expect(dialog.getByRole('button', { name: 'Retry' })).toHaveCount(
        1,
      );
    });

    test('a mergeable PR on a forge with an exhausted rate-limit budget draws no Merge button (#755)', async ({
      page,
    }) => {
      const resetsAt = new Date(Date.now() + 41 * 60 * 1000).toISOString();
      await mockDashboardCustom(
        page,
        [
          forgeHealth('github', {
            restBudget: rateLimit(5000, 0, resetsAt),
          }),
        ],
        [makePR()],
      );
      await page.goto('/pull-requests.html');

      const row = page.locator('#pr-rows .row').first();
      await expect(row.getByText('A pull request')).toBeVisible();
      await expect(
        row.getByRole('button', { name: 'Merge', exact: true }),
      ).toHaveCount(0);
      await expect(row.getByRole('button', { name: 'Retry' })).toHaveCount(0);
      await expect(await openForgeStatus(page)).toContainText('Budget spent');
    });

    test('a permission failure on one PR does not lock Merge for a different PR on the same forge (#918)', async ({
      page,
    }) => {
      const first = makePR({ number: 1 });
      const second = makePR({ number: 2 });
      await mockDashboardCustom(
        page,
        [forgeHealth('github', { repoCount: 2 })],
        [first, second],
      );
      // The force refresh below answers the same board, so it never reaches the
      // real server (which has nothing to refresh for this user).
      await page.route('**/api/v1/dashboard/refresh', (route) =>
        route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify(
            dashboardBody({
              generatedAt: new Date().toISOString(),
              forges: [forgeHealth('github', { repoCount: 2 })],
              pullRequests: [first, second],
              issues: [],
            }),
          ),
        }),
      );
      await page.route('**/api/v1/pull-requests/merge', (route) =>
        route.fulfill({
          status: 403,
          contentType: 'application/json',
          body: JSON.stringify({
            error: 'github: PUT .../merge: Forbidden',
            code: 'permission',
            message:
              'Missing permission — reconnect the account or check the App permissions in Settings.',
          }),
        }),
      );
      await page.goto('/pull-requests.html');

      const rows = page.locator('#pr-rows .row');
      await rows.nth(0).getByRole('button', { name: 'Merge' }).click();
      await rows.nth(0).getByRole('button', { name: 'Confirm merge?' }).click();
      await expect(
        rows.nth(0).getByRole('button', { name: 'Merge', exact: true }),
      ).toHaveAttribute('aria-disabled', 'true');

      // A refusal is about one action on one pull request. The second
      // pull request's Merge was never tried and stays a real button, even
      // after a refresh redraws the board.
      await page.locator('#force-refresh-button').click();
      const secondButton = rows
        .nth(1)
        .getByRole('button', { name: 'Merge', exact: true });
      await expect(secondButton).toBeVisible();
      await expect(secondButton).not.toHaveAttribute('aria-disabled', 'true');
    });
  });

  // #445: reported live — small row-action buttons were easy to miss,
  // landing the click on the row's own stretched link instead. The bare
  // WCAG 2.5.8 floor (24x24 CSS px) was already technically cleared
  // (measured live at 25px tall) before this fix — asserting real
  // comfort margin above that floor, not just the floor itself, is what
  // actually pins the fix rather than re-confirming a compliance number
  // that was never the problem. Measures the real rendered box rather
  // than trusting style.css's own numbers, since padding/line-height/
  // font interactions are exactly what a CSS typo could get wrong
  // without this ever turning red.
  test('the Merge button clears a comfortable target size, not just the bare WCAG 2.5.8 floor', async ({
    page,
  }) => {
    await mockDashboard(page, makePR());
    await page.goto('/pull-requests.html');

    const row = page.locator('#pr-rows .row').first();
    const merge = row.getByRole('button', { name: 'Merge' });
    // boundingBox() doesn't wait for the element; under load the row can
    // still be rendering (#736).
    await expect(merge).toBeVisible();
    const box = await merge.boundingBox();

    expect(box).not.toBeNull();
    expect(box?.width).toBeGreaterThanOrEqual(28);
    expect(box?.height).toBeGreaterThanOrEqual(28);
  });
});
