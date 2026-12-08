import AxeBuilder from '@axe-core/playwright';
import { expect, type Route } from '@playwright/test';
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

test('the header follows CI, behind and labels, and keeps focus', async ({
  page,
}) => {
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
  const status = dialog.getByRole('group', { name: 'Status', exact: true });
  await expect(status).toContainText('Running');
  const closes = dialog.getByLabel(/^Closes: #7/);
  await closes.focus();

  pr = {
    ...base,
    ci: 'failure',
    behind: true,
    labels: [{ name: 'bug', color: 'd73a4a' }],
  };
  await page.evaluate(() =>
    document.querySelector<HTMLElement>('#force-refresh-button')?.click(),
  );

  await expect(status).toContainText('Failed');
  const attributes = dialog.getByRole('group', {
    name: 'Attributes',
    exact: true,
  });
  await expect(attributes).toContainText('bug');
  await expect(attributes).toContainText(/out of date|behind/i);
  await expect(closes).toBeFocused();

  await settle(page);
  expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);
});
