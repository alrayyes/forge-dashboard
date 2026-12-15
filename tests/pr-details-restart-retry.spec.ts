import AxeBuilder from '@axe-core/playwright';
import { expect, type Page } from '@playwright/test';
import { dashboardBody } from './dashboard-body-helper';
import { pullRequestDetailsBody } from './details-body-helper';
import { fullDashboard } from './server-fields-helper';
import { test } from './server-fixture';

// A pull request's details read that meets a restart (503) retries by itself
// and says "Updating. Back in a moment." with no error and no Try again, then
// shows the details when the server answers (#7471). Mocks /api/v1/dashboard
// and the details endpoint only.

const ago = (m: number) => new Date(Date.now() - m * 60_000).toISOString();
const noReactions = {
  thumbsUp: { count: 0, logins: [] },
  thumbsDown: { count: 0, logins: [] },
};

const pr = {
  forge: 'github',
  repo: 'alrayyes/forge-dashboard',
  number: 42,
  title: 'Add structured logging',
  url: 'https://example.com/42',
  author: 'ryankes',
  draft: false,
  ci: 'success',
  labels: [],
  createdAt: ago(60),
  updatedAt: ago(5),
  mergeStatus: 'mergeable',
  behind: false,
  kind: 'regular',
};

async function mock(page: Page) {
  let live = 0;
  await page.route('**/api/v1/dashboard/stream*', (r) => r.abort());
  await page.route('**/api/v1/dashboard*', (r) =>
    r.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify(dashboardBody(fullDashboard([pr]))),
    }),
  );
  await page.route('**/api/v1/pull-requests/details*', (r) => {
    if (r.request().url().includes('cached=true'))
      return r.fulfill({ status: 404, body: '{"error":"nothing kept"}' });
    live++;
    if (live === 1)
      return r.fulfill({
        status: 503,
        headers: { 'Retry-After': '3', 'Content-Type': 'application/json' },
        body: '{"error":"restarting"}',
      });
    return r.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify(
        pullRequestDetailsBody({
          description: {
            text: 'The live description.',
            format: 'markdown',
            truncated: false,
            edited: false,
            reactions: noReactions,
          },
          comments: [],
          commentCount: 0,
          commentsTruncated: false,
          releaseNotes: null,
          readAt: ago(1),
        }),
      ),
    });
  });
  return () => live;
}

const axe = async (page: Page) =>
  (
    await new AxeBuilder({ page })
      .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
      .analyze()
  ).violations;

for (const [name, size] of [
  ['desktop', { width: 1280, height: 800 }],
  ['390 px', { width: 390, height: 844 }],
] as const) {
  test(`a 503 on the details read says Updating, then shows the details (${name})`, async ({
    page,
  }) => {
    await page.setViewportSize(size);
    const reads = await mock(page);
    await page.goto('/pull-requests.html');
    await page
      .locator('#pr-rows .row')
      .first()
      .getByRole('button', { name: /^#\d+ / })
      .click();

    const dialog = page.getByRole('dialog', { name: /^Pull request details/ });
    await expect(dialog).toContainText('Updating. Back in a moment.');
    await expect(dialog.getByRole('alert')).toHaveCount(0);
    await expect(dialog.getByText('Try again')).toHaveCount(0);
    expect(await axe(page)).toEqual([]);

    await expect(dialog).toContainText('The live description.');
    await expect(dialog).not.toContainText('Updating. Back in a moment.');
    expect(reads()).toBe(2);
  });
}
