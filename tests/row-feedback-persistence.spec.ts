import { expect, type Locator, type Page, type Route } from '@playwright/test';
import { dashboardBody } from './dashboard-body-helper';
import { forgeHealth } from './forge-health-helper';
import { test } from './server-fixture';

// #724: a row's failure line outlives a reload, for the life of the tab. A
// request still queued comes back from the server's own updateRequest (#982),
// so only finished entries are stored here.

function makePR(number: number) {
  return {
    forge: 'github',
    repo: 'alrayyes/forge-dashboard',
    number,
    title: `Pull request ${number}`,
    url: `https://example.com/${number}`,
    author: 'claude',
    draft: false,
    ci: 'success',
    labels: [],
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
    mergeStatus: 'blocked',
    behind: true,
  };
}

// Serves two behind pull requests. Update branch succeeds on #1 (the server
// then carries its queued request, as it does in production) and is refused
// on #2.
async function setup(page: Page) {
  const prs = [makePR(1), makePR(2)];
  const recorded = new Set<number>();
  const served = () =>
    prs.map((pr) =>
      recorded.has(pr.number)
        ? {
            ...pr,
            updateRequest: {
              phase: 'queued',
              requestedAt: new Date().toISOString(),
              expiresAt: new Date(Date.now() + 5 * 60_000).toISOString(),
            },
          }
        : pr,
    );
  const body = () =>
    JSON.stringify(
      dashboardBody({
        generatedAt: new Date().toISOString(),
        forges: [forgeHealth('github')],
        pullRequests: served(),
        issues: [],
      }),
    );
  for (const pattern of ['**/api/v1/dashboard*', '**/api/v1/dashboard/refresh'])
    await page.route(pattern, (route: Route) =>
      route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: body(),
      }),
    );
  await page.route('**/api/v1/pull-requests/update-branch', (route: Route) => {
    const { number } = route.request().postDataJSON() as { number: number };
    if (number === 2)
      return route.fulfill({
        status: 502,
        contentType: 'application/json',
        body: JSON.stringify({ error: 'x', message: 'upstream broke' }),
      });
    recorded.add(number);
    return route.fulfill({ status: 202 });
  });
  await page.route('**/api/v1/dashboard/stream*', (route: Route) =>
    route.abort(),
  );
  await page.goto('/pull-requests.html');
}

const rowFor = (page: Page, n: number): Locator =>
  page.locator('#pr-rows .row', { hasText: `Pull request ${n}` });

async function updateBranch(page: Page, n: number) {
  await rowFor(page, n).getByRole('button', { name: 'Update branch' }).click();
}

test.describe('row feedback across a reload', () => {
  test('a failed row and a queued row look the same after a reload', async ({
    page,
  }) => {
    await setup(page);
    await updateBranch(page, 1);
    await updateBranch(page, 2);
    await expect(rowFor(page, 2).locator('.row-feedback')).toContainText(
      'Failed',
    );

    await page.reload();

    // The row carries both states again: the restored failure line, and the
    // request the server still holds as queued.
    await expect(rowFor(page, 2).locator('.row-feedback')).toContainText(
      'Failed',
    );
    await expect(rowFor(page, 2).locator('.row-feedback')).toContainText(
      'upstream broke',
    );
    await expect(
      rowFor(page, 2).locator('.row-feedback').getByRole('button', {
        name: 'Retry',
      }),
    ).toHaveCount(0);
    await expect(rowFor(page, 1).locator('.wait-chip-label')).toHaveText(
      'Updating branch',
    );
  });

  test('with storage blocked the page works as before, with nothing restored', async ({
    page,
  }) => {
    await page.addInitScript(() => {
      const refuse = () => {
        throw new DOMException('blocked', 'SecurityError');
      };
      Object.defineProperty(window, 'sessionStorage', {
        get: refuse,
      });
    });
    await setup(page);
    await updateBranch(page, 2);
    await expect(rowFor(page, 2).locator('.row-feedback')).toContainText(
      'Failed',
    );

    await page.reload();

    await expect(rowFor(page, 2).locator('.row-feedback')).toHaveCount(0);
    await expect(rowFor(page, 1)).toBeVisible();
  });
});
