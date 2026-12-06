import AxeBuilder from '@axe-core/playwright';
import { expect, type Page, type Route } from '@playwright/test';
import { dashboardBody } from './dashboard-body-helper';
import { pullRequestDetailsBody } from './details-body-helper';
import { forgeHealth } from './forge-health-helper';
import { test } from './server-fixture';

// A pull request's pill for an issue that is already closed is struck through
// and says "closed", in words and in its accessible name. An open issue and
// one whose state was not read (`unknown`) are drawn plain. Mocks
// /api/v1/dashboard and the details endpoints only.

const NOW = new Date();
const ago = (minutes: number) =>
  new Date(NOW.getTime() - minutes * 60_000).toISOString();

const REPO = 'alrayyes/forge-dashboard';

const link = (number: number, state: 'open' | 'closed' | 'unknown') => ({
  repo: REPO,
  number,
  relation: 'closes',
  state,
  tracked: true,
  url: `https://example.com/${REPO}/issues/${number}`,
  pageUrl: `/issues.html?issue=github/${REPO}/${number}`,
});

const pullRequest = (closesIssues: unknown[]) => ({
  forge: 'github',
  repo: REPO,
  number: 1,
  title: 'Pull request 1',
  url: 'https://example.com/pull/1',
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
  refsIssues: [],
  mentionsIssues: [],
});

const noReactions = {
  thumbsUp: { count: 0, logins: [] },
  thumbsDown: { count: 0, logins: [] },
};
const details = pullRequestDetailsBody({
  description: {
    text: 'The text.',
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

async function mockBoard(page: Page, closesIssues: unknown[]) {
  await page.route('**/api/v1/dashboard/stream*', (route) => route.abort());
  await page.route('**/api/v1/dashboard*', (route: Route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify(
        dashboardBody({
          generatedAt: new Date().toISOString(),
          forges: [forgeHealth('github')],
          pullRequests: [pullRequest(closesIssues)],
          issues: [],
        }),
      ),
    }),
  );
  await page.route('**/api/v1/pull-requests/details*', (route: Route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify(details),
    }),
  );
}

const pills = (page: Page) => page.locator('#pr-rows .row .closing-issue');
const struck = (pill: ReturnType<typeof pills>) =>
  pill.locator('.linked-pr-struck');

test.describe('a pull request row pill for a closed issue', () => {
  test('is struck through, says closed and is named closed', async ({
    page,
  }) => {
    await mockBoard(page, [link(10, 'closed'), link(11, 'open')]);
    await page.goto('/pull-requests.html');

    const closed = pills(page).nth(0);
    await expect(closed).toContainText('Closes #10');
    await expect(closed.locator('.linked-pr-closed')).toHaveText('closed');
    await expect(struck(closed)).toHaveCSS(
      'text-decoration-line',
      'line-through',
    );
    // The word is not struck: it is the cue that does not depend on the line.
    await expect(closed.locator('.linked-pr-closed')).toHaveCSS(
      'text-decoration-line',
      'none',
    );
    await expect(closed).toHaveAccessibleName(
      'Closes #10, closed, opens the issue',
    );
  });

  test('leaves an open pill and an unknown one plain', async ({ page }) => {
    await mockBoard(page, [link(11, 'open'), link(12, 'unknown')]);
    await page.goto('/pull-requests.html');

    await expect(pills(page)).toHaveCount(2);
    for (const [index, number] of [11, 12].entries()) {
      const pill = pills(page).nth(index);
      await expect(pill).toHaveText(`Closes #${number}`);
      await expect(pill.locator('.linked-pr-struck')).toHaveCount(0);
      await expect(pill.locator('.linked-pr-closed')).toHaveCount(0);
      await expect(pill).toHaveAccessibleName(
        `Closes #${number}, opens the issue`,
      );
    }
  });

  test('has no accessibility violations beside open and unknown pills', async ({
    page,
  }) => {
    await mockBoard(page, [link(10, 'closed'), link(11, 'unknown')]);
    await page.goto('/pull-requests.html');
    await expect(pills(page).nth(0).locator('.linked-pr-closed')).toBeVisible();

    const results = await new AxeBuilder({ page })
      .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
      .analyze();
    expect(results.violations).toEqual([]);
  });
});

test.describe('the Related band pill for a closed issue', () => {
  test('is struck through, says closed and is named closed', async ({
    page,
  }) => {
    await mockBoard(page, [link(10, 'closed')]);
    await page.goto('/pull-requests.html');
    await page.locator('#pr-rows .row button.title').click();

    const dialog = page.getByRole('dialog');
    const pill = dialog.locator('a.closing-issue');
    await expect(pill).toHaveCount(1);
    await expect(pill.locator('.linked-pr-closed')).toHaveText('closed');
    await expect(pill.locator('.linked-pr-struck')).toHaveCSS(
      'text-decoration-line',
      'line-through',
    );
    await expect(pill).toHaveAccessibleName(
      'Closes: #10, closed, opens the issue',
    );

    const results = await new AxeBuilder({ page })
      .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
      .analyze();
    expect(results.violations).toEqual([]);
  });
});
