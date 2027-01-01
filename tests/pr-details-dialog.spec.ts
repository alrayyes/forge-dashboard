import { expect, type Page, type Route } from '@playwright/test';
import { dashboardBody } from './dashboard-body-helper';
import { pullRequestDetailsBody } from './details-body-helper';
import { forgeHealth } from './forge-health-helper';
import { test } from './server-fixture';

// The journeys that need a real browser against the real app: opening the
// dialog from a row, and recovering from a chunk that failed to load. The
// dialog's contents, layout and axe checks are in
// web/src/lib/page/pr-details-dialog.component.ts (#5931).

const NOW = new Date();
const ago = (minutes: number) =>
  new Date(NOW.getTime() - minutes * 60_000).toISOString();

function makePR(overrides: Record<string, unknown> = {}) {
  return {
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
    ...overrides,
  };
}

const noReactions = {
  thumbsUp: { count: 0, logins: [] },
  thumbsDown: { count: 0, logins: [] },
};

function body(text: string, extra: Record<string, unknown> = {}) {
  return {
    text,
    format: 'markdown',
    truncated: false,
    edited: false,
    reactions: noReactions,
    ...extra,
  };
}

function details(overrides: Record<string, unknown> = {}) {
  return pullRequestDetailsBody({
    description: body('This adds **structured** logging.'),
    comments: [],
    commentCount: 0,
    commentsTruncated: false,
    releaseNotes: null,
    ...overrides,
  });
}

async function mockDashboard(page: Page, pullRequests: unknown[]) {
  await page.route('**/api/v1/dashboard/stream*', (route) => route.abort());
  await page.route('**/api/v1/dashboard*', (route: Route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify(
        dashboardBody({
          generatedAt: new Date().toISOString(),
          forges: [forgeHealth('github'), forgeHealth('forgejo')],
          pullRequests,
          issues: [],
        }),
      ),
    }),
  );
}

// A dialog first asks for the copy the server kept (`cached=true`). Nothing is
// kept here, the realistic first open, so that read answers 404 and is listed
// in `kept`; `urls` holds the live reads only.
async function mockDetails(page: Page, payload: unknown, status = 200) {
  const urls: string[] & { kept: string[] } = Object.assign([] as string[], {
    kept: [] as string[],
  });
  await page.route('**/api/v1/pull-requests/details*', (route: Route) => {
    if (route.request().url().includes('cached=true')) {
      urls.kept.push(route.request().url());
      return route.fulfill({
        status: 404,
        contentType: 'application/json',
        body: JSON.stringify({ error: 'nothing kept' }),
      });
    }
    urls.push(route.request().url());
    return route.fulfill({
      status,
      contentType: 'application/json',
      body: JSON.stringify(payload),
    });
  });
  return urls;
}

const trigger = (page: Page) =>
  page
    .locator('#pr-rows .row')
    .first()
    .getByRole('button', { name: /^#\d+ / });
const dialog = (page: Page) =>
  page.getByRole('dialog', { name: /^Pull request details/ });

test.describe('pull request details dialog', () => {
  test('opens from the row trigger by mouse, fetches once and shows the header and description', async ({
    page,
  }) => {
    await mockDashboard(page, [makePR()]);
    const urls = await mockDetails(page, details());
    await page.goto('/pull-requests.html');

    await trigger(page).click();
    await expect(dialog(page)).toBeVisible();
    await expect(dialog(page)).toContainText('alrayyes/forge-dashboard #42');
    await expect(dialog(page)).toContainText('Add structured logging');
    await expect(dialog(page).getByText('GitHub').first()).toBeVisible();
    await expect(dialog(page).locator('strong')).toHaveText('structured');
    // One live read and one read of the kept copy.
    expect(urls).toHaveLength(1);
    expect(urls.kept).toHaveLength(1);
    const url = new URL(urls[0]);
    expect(url.searchParams.get('forge')).toBe('github');
    expect(url.searchParams.get('fullName')).toBe('alrayyes/forge-dashboard');
    expect(url.searchParams.get('number')).toBe('42');
    await expect(dialog(page).locator('a.open-on-forge')).toHaveAttribute(
      'href',
      'https://example.com/42',
    );
  });

  test('a failed markdown chunk shows a plain error and Try again recovers once the network is back', async ({
    page,
  }) => {
    await mockDashboard(page, [makePR()]);
    await mockDetails(page, details());
    let failChunks = false;
    await page.route('**/_app/immutable/**/*.js', (route) =>
      failChunks ? route.abort() : route.continue(),
    );
    await page.goto('/pull-requests.html');
    await expect(trigger(page)).toBeVisible();
    failChunks = true;
    await trigger(page).click();
    await expect(dialog(page).getByRole('alert')).toContainText(
      'Could not load the details',
    );
    // Technical text stays out of the UI.
    await expect(dialog(page).getByRole('alert')).not.toContainText('/_app/');
    await expect(dialog(page).getByRole('alert')).not.toContainText(
      'dynamically imported',
    );
    failChunks = false;
    await dialog(page).getByRole('button', { name: 'Try again' }).click();
    await expect(dialog(page).locator('strong')).toHaveText('structured');
  });
});
