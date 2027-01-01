import AxeBuilder from '@axe-core/playwright';
import { expect, type Page, type Route } from '@playwright/test';
import { checkLinkName } from './check-link-name-helper';
import { serveChecks } from './checks-feed-helper';
import { PIPELINE } from './ci-pill-name-helper';
import { dashboardBody } from './dashboard-body-helper';
import { type Forge, forgeHealth } from './forge-health-helper';
import { test } from './server-fixture';
import { showEveryCheck } from './show-every-check';

// The journey of reading a pull request's checks and rerunning them, end to
// end. Every other state of the dialog is a component test, in
// web/src/lib/page/pull-request-checks.component.ts.

interface MockPR {
  forge: string;
  repo: string;
  number: number;
  title: string;
  url: string;
  author: string;
  draft: boolean;
  ci: string;
  labels: string[];
  createdAt: string;
  updatedAt: string;
  mergeStatus: string;
  behind: boolean;
  allowedActions?: unknown[];
}

function makePR(overrides: Partial<MockPR> = {}): MockPR {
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
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
    mergeStatus: 'mergeable',
    behind: false,
    ...overrides,
  };
}

function mockDashboard(
  page: Page,
  forge: Forge,
  pr?: MockPR,
  health: Record<string, unknown> = {},
) {
  return page.route('**/api/v1/dashboard*', (route: Route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify(
        dashboardBody({
          generatedAt: new Date().toISOString(),
          forges: [forgeHealth(forge, health)],
          pullRequests: pr ? [pr] : [],
          issues: [],
        }),
      ),
    }),
  );
}

async function mockChecks(
  page: Page,
  body: { checks?: unknown[]; error?: string },
) {
  return await serveChecks(page, () =>
    body.error === undefined ? (body.checks ?? []) : { error: body.error },
  );
}

test.describe('pull request pipeline checks panel', () => {
  test.beforeEach(async ({ page }) => {
    // The live stream isn't part of these tests. Aborted, so no real stream
    // stays open against the server, and a
    // real snapshot can't be pushed over the mock.
    await page.route('**/api/v1/dashboard/stream*', (route) => route.abort());
  });

  test('clicking View pipeline requests checks for that exact pull request and lists them', async ({
    page,
  }) => {
    await showEveryCheck(page);
    await mockDashboard(page, 'github', makePR());
    const { asked } = await mockChecks(page, {
      checks: [
        {
          name: 'build',
          status: 'completed',
          conclusion: 'success',
          url: 'https://github.com/alrayyes/forge-dashboard/runs/1',
        },
        {
          name: 'test',
          status: 'in_progress',
          url: 'https://github.com/alrayyes/forge-dashboard/runs/2',
        },
      ],
    });
    await page.goto('/pull-requests.html');

    const row = page.locator('#pr-rows .row').first();
    await row.getByRole('button', PIPELINE).click();

    const dialog = page.getByRole('dialog', { name: 'Pipeline checks' });
    await expect(dialog).toBeVisible();
    await expect(dialog).toContainText('alrayyes/forge-dashboard#42');

    const items = dialog.locator('.pipeline-check');
    await expect(items).toHaveCount(2);
    // Running comes before Passed, whatever order the forge sent.
    await expect(items.nth(0)).toContainText('test');
    await expect(items.nth(0)).toContainText('Running');
    await expect(items.nth(1)).toContainText('build');
    await expect(items.nth(1)).toContainText('Passed');

    const buildLink = dialog.getByRole('link', {
      name: checkLinkName('Open check page', 'build'),
    });
    await expect(buildLink).toHaveAttribute(
      'href',
      'https://github.com/alrayyes/forge-dashboard/runs/1',
    );
    await expect(buildLink).toHaveAttribute('target', '_blank');
    await expect(buildLink).toHaveAttribute('rel', 'noopener');

    expect(asked).toEqual([
      {
        kind: 'pull_request',
        forge: 'github',
        fullName: 'alrayyes/forge-dashboard',
        number: 42,
      },
    ]);
  });

  test('a failing GitHub pull request offers "Rerun failed checks", which posts for that pull request and shows a queued state', async ({
    page,
  }) => {
    await mockDashboard(page, 'github', makePR({ ci: 'failure' }));
    await mockChecks(page, {
      checks: [
        {
          name: 'test',
          status: 'completed',
          conclusion: 'failure',
          runId: 1,
          url: '',
          required: true,
        },
      ],
    });
    let posted: unknown = null;
    await page.route('**/api/v1/pull-requests/rerun-checks', async (route) => {
      posted = route.request().postDataJSON();
      await route.fulfill({ status: 204 });
    });
    await page.goto('/pull-requests.html');

    await page
      .locator('#pr-rows .row')
      .first()
      .getByRole('button', PIPELINE)
      .click();
    const dialog = page.getByRole('dialog', { name: 'Pipeline checks' });
    await dialog.getByRole('button', { name: 'Rerun failed checks' }).click();

    await expect(dialog.getByRole('status')).toContainText(
      'The new results show here',
    );
    expect(posted).toEqual({
      forge: 'github',
      fullName: 'alrayyes/forge-dashboard',
      number: 42,
    });
    await expect(
      dialog.getByRole('button', { name: 'Rerun queued' }),
    ).toBeDisabled();

    const results = await new AxeBuilder({ page })
      .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
      .analyze();
    expect(results.violations).toEqual([]);
  });
});
