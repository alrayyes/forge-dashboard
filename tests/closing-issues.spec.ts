import AxeBuilder from '@axe-core/playwright';
import { expect, type Page, type Route } from '@playwright/test';
import { dashboardBody } from './dashboard-body-helper';
import { pullRequestDetailsBody } from './details-body-helper';
import { forgeHealth } from './forge-health-helper';
import { test } from './server-fixture';

// A pull request that will close issues shows a pill for each, and the link
// opens that issue's pop-up on the Issues page. Mocks /api/v1/dashboard and the
// details endpoints only and writes no saved state.

const NOW = new Date();
const ago = (minutes: number) =>
  new Date(NOW.getTime() - minutes * 60_000).toISOString();

const REPO = 'alrayyes/forge-dashboard';
const address = (number: number, repo = REPO) =>
  `/issues.html?issue=github/${repo}/${number}`;

const closing = (number: number, repo = REPO) => ({
  repo,
  number,
  url: `https://example.com/${repo}/issues/${number}`,
  pageUrl: address(number, repo),
});

const issue = (number: number) => ({
  forge: 'github',
  repo: REPO,
  number,
  title: `Issue ${number}`,
  url: `https://example.com/issues/${number}`,
  author: 'ryankes',
  labels: [],
  createdAt: ago(60),
  updatedAt: ago(5),
  linkedPullRequests: [],
});

const pullRequest = (number: number, closesIssues: unknown[]) => ({
  forge: 'github',
  repo: REPO,
  number,
  title: `Pull request ${number}`,
  url: `https://example.com/pull/${number}`,
  author: 'ryankes',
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

const noReactions = {
  thumbsUp: { count: 0, logins: [] },
  thumbsDown: { count: 0, logins: [] },
};
const details = pullRequestDetailsBody({
  description: {
    text: 'The **issue** text.',
    format: 'markdown',
    truncated: false,
    edited: false,
    reactions: noReactions,
  },
  comments: [],
  commentCount: 0,
  commentsTruncated: false,
  releaseNotes: null,
});

type Board = { pullRequests?: unknown[]; issues?: unknown[] };

async function mockBoard(page: Page, board: Board) {
  await page.route('**/api/v1/dashboard/stream*', (route) => route.abort());
  await page.route('**/api/v1/dashboard*', (route: Route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify(
        dashboardBody({
          generatedAt: new Date().toISOString(),
          forges: [forgeHealth('github')],
          pullRequests: board.pullRequests ?? [],
          issues: board.issues ?? [],
        }),
      ),
    }),
  );
  for (const endpoint of ['pull-requests', 'issues'])
    await page.route(`**/api/v1/${endpoint}/details*`, (route: Route) =>
      route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify(details),
      }),
    );
}

const pills = (page: Page, number: number) =>
  page
    .locator('#pr-rows .row', { hasText: `Pull request ${number}` })
    .locator('.closing-issue');
const issueDialog = (page: Page) =>
  page.getByRole('dialog', { name: /^Issue details/ });

test.describe('the pill on a pull request row', () => {
  test('shows the issue number, opens it, and says what it is to a screen reader', async ({
    page,
  }) => {
    await mockBoard(page, {
      pullRequests: [pullRequest(1, [closing(12)]), pullRequest(2, [])],
    });
    await page.goto('/pull-requests.html');

    await expect(pills(page, 1)).toHaveCount(1);
    await expect(pills(page, 1)).toHaveText('#12');
    await expect(pills(page, 1)).toHaveAccessibleName(
      'Closes #12, opens the issue',
    );
    await expect(pills(page, 2)).toHaveCount(0);
  });

  test('names the repository when the issue is in another one', async ({
    page,
  }) => {
    await mockBoard(page, {
      pullRequests: [pullRequest(1, [closing(4, 'alrayyes/other')])],
    });
    await page.goto('/pull-requests.html');

    await expect(pills(page, 1)).toHaveText('alrayyes/other#4');
    await expect(
      page.locator('#pr-rows .row').first().locator('.linked-pr-lead'),
    ).toHaveText('Closes');
  });

  test('shows three of several and a +N that opens the related list', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 390, height: 800 });
    await mockBoard(page, {
      pullRequests: [
        pullRequest(1, [closing(10), closing(11), closing(12), closing(13)]),
      ],
    });
    await page.goto('/pull-requests.html');

    await expect(pills(page, 1)).toHaveCount(3);
    const more = page.getByRole('button', { name: /^1 more/ });
    await expect(more).toHaveText('+1');
    await expect(more).toHaveAccessibleName(
      '1 more linked issues, opens the related list',
    );
  });

  test('is also in the pull request pop-up', async ({ page }) => {
    await mockBoard(page, { pullRequests: [pullRequest(1, [closing(12)])] });
    await page.goto('/pull-requests.html');

    await page
      .getByRole('button', { name: /Pull request 1/ })
      .first()
      .click();

    const popup = page.getByRole('dialog', { name: /^Pull request details/ });
    await expect(popup.locator('.closing-issue')).toHaveText('#12');
  });

  test('has no accessibility violations in light, dark and at 390 px', async ({
    page,
  }) => {
    await mockBoard(page, {
      pullRequests: [pullRequest(1, [closing(10), closing(11), closing(12)])],
    });
    for (const width of [1280, 390]) {
      await page.setViewportSize({ width, height: 800 });
      for (const scheme of ['light', 'dark'] as const) {
        await page.emulateMedia({ colorScheme: scheme });
        await page.goto('/pull-requests.html');
        await expect(pills(page, 1).first()).toBeVisible();
        const results = await new AxeBuilder({ page })
          .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
          .analyze();
        expect(results.violations, `${scheme} at ${width}px`).toEqual([]);
      }
    }
  });
});

test.describe('the address of an issue', () => {
  test('opening the address directly still opens it', async ({ page }) => {
    await mockBoard(page, { issues: [issue(12)] });

    await page.goto(address(12));

    await expect(issueDialog(page)).toBeVisible();
    await expect(issueDialog(page).locator('strong')).toHaveText('issue');
  });

  test("closing the pop-up opened from the address puts focus on that issue's title", async ({
    page,
  }) => {
    await mockBoard(page, { issues: [issue(12), issue(13)] });

    await page.goto(address(12));
    await expect(issueDialog(page)).toBeVisible();
    const open = await new AxeBuilder({ page })
      .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
      .analyze();
    expect(open.violations, 'pop-up open').toEqual([]);
    await page.keyboard.press('Escape');

    await expect(issueDialog(page)).toBeHidden();
    await expect(
      page.getByRole('button', { name: '#12 Issue 12' }),
    ).toBeFocused();
    const closed = await new AxeBuilder({ page })
      .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
      .analyze();
    expect(closed.violations, 'pop-up closed').toEqual([]);
  });

  test('closing it when the filters leave the row out puts focus on the first drawn control, not the page', async ({
    page,
    context,
    baseURL,
  }) => {
    await mockBoard(page, {
      issues: [issue(12), { ...issue(13), author: 'someone-else' }],
    });
    await context.addCookies([
      {
        name: 'forge-board-filters',
        value: encodeURIComponent(
          JSON.stringify({
            rev: 2_000_000_000,
            shared: { author: 'github:someone-else' },
          }),
        ),
        url: baseURL,
      },
    ]);

    await page.goto(address(12));
    await expect(issueDialog(page)).toBeVisible();
    await expect(
      page.locator('#issue-rows .row', { hasText: 'Issue 12' }),
    ).toHaveCount(0);
    await page.keyboard.press('Escape');

    await expect(issueDialog(page)).toBeHidden();
    // The cookie's pick leaves one row, so the title box is hidden (#3823):
    // focus lands on the first enabled control still drawn (the sort box is
    // not drawn over one row, #4680, so the picked Author filter here), not the page.
    await expect(page.getByLabel('Filter by title')).toBeHidden();
    await expect(page.getByLabel('Sort issues by')).toBeHidden();
    await expect(page.locator('#shared-author-filter-button')).toBeFocused();
    await context.clearCookies({ name: 'forge-board-filters' });
  });

  test('closing it onto a hidden title box on a phone puts focus on the Filters button', async ({
    page,
    context,
    baseURL,
  }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await mockBoard(page, {
      issues: [issue(12), { ...issue(13), author: 'someone-else' }],
    });
    await context.addCookies([
      {
        name: 'forge-board-filters',
        value: encodeURIComponent(
          JSON.stringify({
            rev: 2_000_000_000,
            shared: { author: 'github:someone-else' },
          }),
        ),
        url: baseURL,
      },
    ]);

    await page.goto(address(12));
    await expect(issueDialog(page)).toBeVisible();
    await page.keyboard.press('Escape');

    await expect(issueDialog(page)).toBeHidden();
    await expect(page.getByLabel('Filter by title')).toBeHidden();
    await expect(page.locator('#filters-button')).toBeFocused();
    await context.clearCookies({ name: 'forge-board-filters' });
  });

  test('a pop-up opened from a row still returns focus to that row', async ({
    page,
  }) => {
    await mockBoard(page, { issues: [issue(12), issue(13)] });
    await page.goto('/issues.html');

    const title = page.getByRole('button', { name: '#13 Issue 13' });
    await title.click();
    await expect(issueDialog(page)).toBeVisible();
    await page.keyboard.press('Escape');

    await expect(title).toBeFocused();
  });

  test('says plainly when the issue is not on the board', async ({ page }) => {
    await mockBoard(page, { issues: [issue(12)] });

    await page.goto(address(99));

    await expect(issueDialog(page)).toBeHidden();
    await expect(page.locator('#issue-address-note')).toHaveText(
      `Issue ${REPO} #99 is not open any more, is hidden by your settings, or this dashboard does not track it.`,
    );
    await expect(page.locator('#issue-rows .row')).toHaveCount(1);
  });

  test('a malformed address opens nothing', async ({ page }) => {
    await mockBoard(page, { issues: [issue(12)] });

    await page.goto('/issues.html?issue=github/nonsense');

    await expect(page.locator('#issue-rows .row')).toHaveCount(1);
    await expect(issueDialog(page)).toBeHidden();
    await expect(page.locator('#issue-address-note')).toBeHidden();
  });
});
