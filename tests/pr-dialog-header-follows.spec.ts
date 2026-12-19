import AxeBuilder from '@axe-core/playwright';
import { expect, type Page, type Route } from '@playwright/test';
import { pullRequestDetailsBody } from './details-body-helper';
import { fullDashboard } from './server-fields-helper';
import { test } from './server-fixture';
import { settle } from './settle-helper';

// The open dialog's header follows the pull request (#6435).

const base = {
  forge: 'github',
  repo: 'alrayyes/forge-dashboard',
  number: 42,
  title: 'A pull request',
  url: 'https://example.com/42',
  author: 'claude',
  draft: false,
  kind: 'regular',
  ci: 'pending',
  labels: [] as { name: string; color: string }[],
  createdAt: '2026-01-01T00:00:00Z',
  updatedAt: '2026-01-01T00:00:00Z',
  mergeStatus: 'mergeable',
  closesIssues: [
    {
      repo: 'alrayyes/forge-dashboard',
      number: 7,
      title: 'An issue',
      url: 'https://example.com/7',
      pageUrl: 'https://example.com/7',
      relation: 'closes',
      state: 'open',
    },
  ],
};

// Opens the pull request's dialog; `change` is what the next read answers.
async function openDialog(page: Page) {
  let pr: Record<string, unknown> = { ...base, behind: false };
  await page.route('**/api/v1/dashboard/stream*', (route) => route.abort());
  const answer = (route: Route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify(fullDashboard([pr as typeof base])),
    });
  await page.route('**/api/v1/dashboard*', answer);
  await page.route('**/api/v1/dashboard/refresh*', answer);
  await page.route('**/api/v1/pull-requests/details*', (route) =>
    route.fulfill({
      json: pullRequestDetailsBody({
        description: {
          text: 'A description',
          format: 'markdown',
          truncated: false,
          edited: false,
          reactions: {
            thumbsUp: { count: 0, logins: [] },
            thumbsDown: { count: 0, logins: [] },
          },
        },
        comments: [],
        commentCount: 0,
        commentsTruncated: false,
        releaseNotes: null,
      }),
    }),
  );
  await page.goto('/pull-requests.html');
  await page.locator('#pr-rows .row button.title').click();
  const dialog = page.getByRole('dialog');
  const change = async (over: Record<string, unknown>) => {
    pr = { ...base, behind: false, ...over };
    await page.evaluate(() =>
      document.querySelector<HTMLElement>('#force-refresh-button')?.click(),
    );
  };
  return { dialog, change };
}

test('the header follows CI, behind and labels, and keeps focus', async ({
  page,
}) => {
  const { dialog, change } = await openDialog(page);
  const status = dialog.getByRole('group', { name: 'Status', exact: true });
  await expect(status).toContainText('Running');
  const closes = dialog.getByLabel(/^Closes: #7/);
  await closes.focus();

  await change({
    ci: 'failure',
    behind: true,
    labels: [{ name: 'bug', color: 'd73a4a' }],
  });

  await expect(status).toContainText('Failed');
  const attributes = dialog.getByRole('group', {
    name: 'Attributes',
    exact: true,
  });
  await expect(attributes).toContainText('bug');
  // Behind is the status chip's now, not an attribute (#7280).
  await expect(status).toContainText(/behind/i);
  await expect(closes).toBeFocused();

  await settle(page);
  expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);
});

test('focus stays on its issue when another is linked before it', async ({
  page,
}) => {
  const { dialog, change } = await openDialog(page);
  const seven = dialog.getByLabel(/^Closes: #7/);
  await seven.focus();

  const [issue] = base.closesIssues;
  await change({
    closesIssues: [
      {
        ...issue,
        number: 6,
        url: 'https://example.com/6',
        pageUrl: 'https://example.com/6',
      },
      issue,
    ],
  });

  await expect(dialog.getByLabel(/^Closes: #6/)).toBeVisible();
  await expect(seven).toBeFocused();
});

// #5191. No lower layer sees the header's pill, the checks dialog stacked over
// the pull request's dialog and focus coming back across the two at once.
test('the CI pill in the dialog opens the checks and gets focus back', async ({
  page,
}) => {
  const { dialog } = await openDialog(page);
  const pill = dialog
    .getByRole('group', { name: 'Status', exact: true })
    .getByRole('button')
    .first();
  await expect(pill).toContainText('Running');
  await expect(page.locator('[id^="pipeline-trigger-"]')).toHaveCount(1);
  await expect(page.locator('[id^="dlg-pipeline-trigger-"]')).toHaveCount(1);

  await pill.focus();
  await page.keyboard.press('Enter');
  const checks = page.getByRole('dialog', { name: /checks|pipeline/i });
  await expect(checks).toBeVisible();
  await settle(page);
  expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);

  await page.keyboard.press('Escape');
  await expect(checks).toBeHidden();
  await expect(dialog).toBeVisible();
  await expect(pill).toBeFocused();
});
