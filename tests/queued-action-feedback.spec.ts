import AxeBuilder from '@axe-core/playwright';
import { expect, type Route } from '@playwright/test';
import { dashboardBody } from './dashboard-body-helper';
import { forgeHealth } from './forge-health-helper';
import { test } from './server-fixture';

// The queued state after Update branch and the bot rebases (#680, #714) is
// checked in web/src/lib/page/queued-action-feedback.component.ts (#5931). This
// stays here for the axe scan of the whole built page: the document and its
// landmarks, which a mounted component doesn't have.

function snapshot(requested: boolean) {
  const now = new Date().toISOString();
  return dashboardBody({
    generatedAt: now,
    forges: [forgeHealth('github')],
    pullRequests: [
      {
        forge: 'github',
        repo: 'alrayyes/forge-dashboard',
        number: 42,
        title: 'A pull request',
        url: 'https://example.com/42',
        author: 'claude',
        draft: false,
        ci: 'success',
        labels: [],
        createdAt: now,
        updatedAt: now,
        mergeStatus: 'blocked',
        behind: true,
        // What the server puts on a pull request once an Update branch was
        // accepted and the branch is still behind (#982).
        ...(requested && {
          updateRequest: {
            phase: 'queued',
            requestedAt: now,
            expiresAt: new Date(Date.now() + 5 * 60_000).toISOString(),
          },
        }),
      },
    ],
    issues: [],
  });
}

test('queued state: Update branch has no axe violations while queued', async ({
  page,
}) => {
  let accepted = false;
  const answer = (route: Route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify(snapshot(accepted)),
    });
  await page.route('**/api/v1/dashboard*', answer);
  await page.route('**/api/v1/dashboard/refresh', answer);
  await page.route('**/api/v1/pull-requests/update-branch', (route: Route) => {
    accepted = true;
    return route.fulfill({ status: 204 });
  });
  await page.goto('/pull-requests.html');

  const row = page.locator('#pr-rows .row').first();
  await row.getByRole('button', { name: 'Update branch' }).click();
  await expect(row.locator('.wait-chip-label')).toHaveText('Updating branch');

  const results = await new AxeBuilder({ page })
    .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
    .analyze();
  expect(results.violations).toEqual([]);
});
