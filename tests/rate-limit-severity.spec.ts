import { expect, type Page, type Route } from '@playwright/test';
import { dashboardBody } from './dashboard-body-helper';
import { forgeHealth, openForgeStatus } from './forge-health-helper';
import { rateLimit } from './rate-limit-mock';
import { test } from './server-fixture';

// #806, #2929: the live status grades each rate limit from its numbers (the grading
// itself is covered in web/src/lib/rate-limit.test.ts), and a locked action
// offers Retry from the refusal's `code`, not from the words in its message.

const FUTURE = () => new Date(Date.now() + 20 * 60_000).toISOString();

async function open(
  page: Page,
  health: Record<string, unknown>,
  prs: Record<string, unknown>[] = [],
) {
  await page.route('**/api/v1/dashboard/stream*', (route: Route) =>
    route.abort(),
  );
  await page.route('**/api/v1/dashboard*', (route: Route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify(
        dashboardBody({
          generatedAt: new Date().toISOString(),
          forges: [forgeHealth('github', health)],
          pullRequests: prs,
          issues: [],
          repos: [],
          hiddenDrafts: 0,
        }),
      ),
    }),
  );
  await page.goto('/pull-requests.html');
}

test.describe('rate limits are graded by the page (#2929)', () => {
  test('a spent budget is named by the live status', async ({ page }) => {
    await open(page, { restBudget: rateLimit(5000, 0, FUTURE()) });
    await expect(await openForgeStatus(page)).toContainText('Budget spent');
  });

  test('a nearly spent budget is listed with what is left, not called spent', async ({
    page,
  }) => {
    await open(page, { graphqlBudget: rateLimit(5000, 100, FUTURE()) });
    const dialog = await openForgeStatus(page);
    await expect(dialog).toContainText(/GraphQL\s*100 of 5,000 points left/);
    await expect(dialog).not.toContainText('Budget spent');
  });

  // #6344: no later snapshot is needed to drop it.
  test('a spent budget stops being named at its reset', async ({ page }) => {
    await page.clock.install();
    await open(page, { restBudget: rateLimit(5000, 0, FUTURE()) });
    await expect(page.locator('.live-status')).toContainText('budget spent');

    await page.route('**/api/v1/dashboard*', (route: Route) => route.abort());
    await page.clock.fastForward(21 * 60_000);
    await expect(page.locator('.live-status')).not.toContainText(
      'budget spent',
    );
  });

  test('a coded refusal offers Retry whatever words its message holds', async ({
    page,
  }) => {
    await page.route('**/api/v1/pull-requests/update-branch', (route: Route) =>
      route.fulfill({
        status: 409,
        contentType: 'application/json',
        body: JSON.stringify({
          error: 'x',
          code: 'conflict',
          // Mentions a rate limit, but the code says it isn't one.
          message: 'Hit a rate limit of conflicting changes',
        }),
      }),
    );
    await open(page, {}, [
      {
        forge: 'github',
        repo: 'alrayyes/forge-dashboard',
        number: 42,
        title: 'Behind',
        url: 'https://example.com/42',
        author: 'claude',
        draft: false,
        ci: 'success',
        labels: [],
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
        mergeStatus: 'blocked',
        behind: true,
      },
    ]);

    const row = page.locator('#pr-rows .row').first();
    await row.getByRole('button', { name: 'Update branch' }).click();
    await expect(row).toContainText('Hit a rate limit of conflicting changes');
    await expect(
      row.getByRole('button', { name: /Retry/ }).first(),
    ).toBeVisible();
  });
});
