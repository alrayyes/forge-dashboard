import { expect, type Page, type Route } from '@playwright/test';
import { closeAndSettle } from './close-and-settle-helper';
import { dashboardBody } from './dashboard-body-helper';
import { pullRequestDetailsBody } from './details-body-helper';
import { forgeHealth } from './forge-health-helper';
import { test } from './server-fixture';

// One test per pop-up call site that hands the dialog `POPUP_CANDIDATES`
// (#4498). The row each pop-up would return to is filtered out, so every site
// has to name a control of the filter bar. It and `ADDRESS_CANDIDATES` start
// alike and differ only with the Title box and the Filters button both unable
// to take focus. Every list page now draws the Title box, over one row too
// (#6171), so the tests hide it with a stylesheet: swapping any one site's
// list for `ADDRESS_CANDIDATES` then changes the id the pop-up is told to try
// first (the attribute).
//
// The seven sites, in Dashboard.svelte:
//   openClosingIssue          a closing-issue pill in a pull request pop-up
//   followReference           a `#N` naming a pull request this page lists
//   followReference           a `#N` naming an issue
//   openLinkedPullRequest     a linked pill, Pull requests page, listed
//   openLinkedPullRequest     a linked pill, Issues page, the board has it
//   openLinkedPullRequest     a linked pill, the board does not have it
//   openAddressedIssue        `?issue=` naming an issue
//
// Mocks /api/v1/dashboard and the details endpoints only and writes no saved
// state.

const NOW = new Date();
const ago = (minutes: number) =>
  new Date(NOW.getTime() - minutes * 60_000).toISOString();
const REPO = 'alrayyes/forge-dashboard';
const none = { passed: 0, running: 0, waiting: 0, failed: 0 };

const closing = (number: number) => ({
  repo: REPO,
  number,
  url: `https://example.com/issues/${number}`,
  pageUrl: `/issues.html?issue=github/${REPO}/${number}`,
});
const linked = (number: number) => ({
  forge: 'github',
  repo: REPO,
  number,
  draft: false,
  pageUrl: `/pull-requests.html?pr=github/${REPO}/${number}`,
  ci: 'success',
  checks: { ...none, passed: 3 },
  awaitingWorkflowApproval: false,
  runAwaitingApproval: 'not_waiting',
});

const pullRequest = (
  number: number,
  author: string,
  closesIssues: unknown[] = [],
) => ({
  forge: 'github',
  repo: REPO,
  number,
  title: `Pull request ${number}`,
  url: `https://github.com/${REPO}/pull/${number}`,
  author,
  draft: false,
  ci: 'success',
  labels: [],
  createdAt: ago(60),
  updatedAt: ago(5),
  mergeStatus: 'mergeable',
  behind: false,
  kind: 'regular',
  closesIssues,
});
const issue = (
  number: number,
  author: string,
  linkedPullRequests: unknown[] = [],
) => ({
  forge: 'github',
  repo: REPO,
  number,
  title: `Issue ${number}`,
  url: `https://github.com/${REPO}/issues/${number}`,
  author,
  labels: [],
  createdAt: ago(60),
  updatedAt: ago(5),
  linkedPullRequests,
  referencedByPullRequests: [],
  shippedIn: [],
});

// Filtered to ryankes, one row is left on each page: pull request 2 and issue
// 6. Pull request 1 and issue 5 are someone else's, so they are the ones the
// address names, and their rows are gone when their pop-ups close. Pull
// request 9 is not on the board at all.
const mockedBoard = (route: Route) =>
  route.fulfill({
    status: 200,
    contentType: 'application/json',
    body: JSON.stringify(
      dashboardBody({
        generatedAt: new Date().toISOString(),
        forges: [forgeHealth('github')],
        pullRequests: [
          pullRequest(1, 'someone-else', [closing(5)]),
          pullRequest(2, 'ryankes'),
        ],
        issues: [
          issue(5, 'someone-else', [linked(1), linked(2), linked(9)]),
          issue(6, 'ryankes'),
        ],
      }),
    ),
  });

const reactions = {
  thumbsUp: { count: 0, logins: [] },
  thumbsDown: { count: 0, logins: [] },
};

async function mockBoard(page: Page) {
  await page.route('**/api/v1/dashboard/stream*', (route) => route.abort());
  await page.route('**/api/v1/dashboard*', mockedBoard);
  for (const endpoint of ['pull-requests', 'issues'])
    await page.route(`**/api/v1/${endpoint}/details*`, (route: Route) =>
      route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify(
          pullRequestDetailsBody({
            description: {
              text: 'See #2 and #6 for the background.',
              format: 'markdown',
              truncated: false,
              edited: false,
              reactions,
            },
            comments: [],
            commentCount: 0,
            commentsTruncated: false,
            releaseNotes: null,
            state: 'open',
          }),
        ),
      }),
    );
}

const prDialog = (page: Page) =>
  page.getByRole('dialog', { name: /^Pull request details/ });
const issueDialog = (page: Page) =>
  page.getByRole('dialog', { name: /^Issue details/ });

// The pop-up is told the Title box, the last of its list, when neither it nor
// the Filters button (no sheet at this width) can take focus.
// `ADDRESS_CANDIDATES` would name a later control that is drawn, so the id
// alone tells the lists apart.
const POPUP_LAST_CANDIDATE = 'title-filter';
// The first control of the bar that is drawn and enabled with the Title box
// hidden: the Sort select, which follows it in the search row.
const firstDrawnControl = (page: Page) => page.locator('#pr-sort-select');

async function expectPopupFallback(dialog: ReturnType<typeof prDialog>) {
  const page = dialog.page();
  await expect(dialog).toHaveAttribute(
    'data-return-focus-fallback',
    POPUP_LAST_CANDIDATE,
  );
  await closeAndSettle(page);
  await expect(firstDrawnControl(page)).toBeFocused();
}

test.describe('the pop-up fallback at each call site, the row filtered out, no Title box', () => {
  test.beforeEach(async ({ page, baseURL }) => {
    await page.setViewportSize({ width: 1280, height: 844 });
    await mockBoard(page);
    // A constructed sheet, so it applies to a pop-up opened from the address
    // as the page loads, and the page's CSP does not refuse it.
    await page.addInitScript(() => {
      const sheet = new CSSStyleSheet();
      sheet.replaceSync('#title-filter { display: none !important }');
      document.adoptedStyleSheets = [sheet];
    });
    await page.context().addCookies([
      {
        name: 'forge-board-filters',
        value: encodeURIComponent(
          JSON.stringify({
            rev: 2_000_000_000,
            shared: { author: 'github:ryankes' },
          }),
        ),
        url: baseURL,
      },
    ]);
  });
  test.afterEach(async ({ context }) => {
    await context.clearCookies({ name: 'forge-board-filters' });
  });

  test.describe('the Pull requests page', () => {
    test.beforeEach(async ({ page }) => {
      await page.goto(`/pull-requests.html?pr=github/${REPO}/1`);
      await expect(prDialog(page)).toContainText('Pull request 1');
      await expect(page.locator('#pr-rows .row')).toHaveCount(1);
    });

    test('a closing-issue pill: the issue pop-up names the last candidate and closing lands on the Sort select', async ({
      page,
    }) => {
      await prDialog(page).locator('.closing-issue').first().click();
      await expect(issueDialog(page)).toContainText('Issue 5');

      await expectPopupFallback(issueDialog(page));
    });

    test('a #N naming a listed pull request: its pop-up names the last candidate and closing lands on the Sort select', async ({
      page,
    }) => {
      await prDialog(page)
        .getByRole('link', { name: '#2', exact: true })
        .click();
      await expect(prDialog(page)).toContainText('Pull request 2');

      await expectPopupFallback(prDialog(page));
    });

    test('a #N naming an issue: its pop-up names the last candidate and closing lands on the Sort select', async ({
      page,
    }) => {
      await prDialog(page)
        .getByRole('link', { name: '#6', exact: true })
        .click();
      await expect(issueDialog(page)).toContainText('Issue 6');

      await expectPopupFallback(issueDialog(page));
    });

    test('a linked pill naming a listed pull request: its pop-up names the last candidate and closing lands on the Sort select', async ({
      page,
    }) => {
      await prDialog(page).locator('.closing-issue').first().click();
      await expect(issueDialog(page)).toContainText('Issue 5');
      await issueDialog(page).locator('.linked-pr', { hasText: '#2' }).click();
      await expect(prDialog(page)).toContainText('Pull request 2');

      await expectPopupFallback(prDialog(page));
    });
  });

  test.describe('the Issues page', () => {
    test.beforeEach(async ({ page }) => {
      await page.goto(`/issues.html?issue=github/${REPO}/5`);
      await expect(issueDialog(page)).toContainText('Issue 5');
      await expect(page.locator('#issue-rows .row')).toHaveCount(1);
    });

    test('an issue named in the address: its pop-up names the last candidate and closing lands on the Sort select', async ({
      page,
    }) => {
      await expectPopupFallback(issueDialog(page));
    });

    test('a linked pill naming a pull request the board has: its pop-up names the last candidate and closing lands on the Sort select', async ({
      page,
    }) => {
      await issueDialog(page).locator('.linked-pr', { hasText: '#1' }).click();
      await expect(prDialog(page)).toContainText('Pull request 1');

      await expectPopupFallback(prDialog(page));
    });

    test('a linked pill naming a pull request the board lacks: its pop-up names the last candidate and closing lands on the Sort select', async ({
      page,
    }) => {
      await issueDialog(page).locator('.linked-pr', { hasText: '#9' }).click();
      await expect(issueDialog(page)).toContainText('Pull request #9');

      await expectPopupFallback(issueDialog(page));
    });
  });
});
