import AxeBuilder from '@axe-core/playwright';
import { expect, type Page, type Route } from '@playwright/test';
import { dashboardBody } from './dashboard-body-helper';
import { forgeHealth } from './forge-health-helper';
import { test } from './server-fixture';

const LOCK_TEXT =
  'Dependabot ignores commands from a GitHub App. Connect your GitHub account or save a personal access token.';

function repo(name: string, extra: Record<string, unknown> = {}) {
  return {
    forge: 'github',
    fullName: `alrayyes/${name}`,
    hasWebhook: true,
    ignored: false,
    ignoredPRs: false,
    ignoredIssues: false,
    autoUpdateBranch: false,
    rebaseBots: false,
    ...extra,
  };
}

function mockDashboard(
  page: Page,
  repos: Record<string, unknown>[],
  forges: Record<string, unknown>[] = [],
  pullRequests: Record<string, unknown>[] = [],
) {
  void page.route('**/api/v1/dashboard/stream*', (route: Route) =>
    route.abort(),
  );
  return page.route('**/api/v1/dashboard*', (route: Route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify(
        dashboardBody({
          generatedAt: new Date().toISOString(),
          forges,
          pullRequests,
          issues: [],
          repos,
        }),
      ),
    }),
  );
}

async function expectNoAxeViolations(page: Page) {
  const results = await new AxeBuilder({ page })
    .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
    .analyze();
  expect(results.violations).toEqual([]);
}

test.describe('rebase bots setting in Settings, Repositories', () => {
  test('switching a repo on and off calls the endpoints and says so', async ({
    page,
  }) => {
    await mockDashboard(page, [repo('a')]);
    const bodies: unknown[] = [];
    await page.route('**/api/v1/repos/rebase-bots/*', (route) => {
      bodies.push({
        path: new URL(route.request().url()).pathname,
        body: route.request().postDataJSON(),
      });
      return route.fulfill({ status: 204 });
    });
    await page.goto('/settings.html#repositories');

    const row = page.locator('#repositories-rows tr').first();
    await expectNoAxeViolations(page);
    await row
      .getByRole('button', { name: 'Rebase bots on alrayyes/a' })
      .click();
    await expect(
      row.getByRole('button', {
        name: 'Rebase bots on alrayyes/a',
        pressed: true,
      }),
    ).toBeVisible();
    await expect(page.locator('#repositories-status')).toContainText(
      'Rebase bots on for alrayyes/a',
    );
    await expectNoAxeViolations(page);

    await row
      .getByRole('button', { name: 'Rebase bots on alrayyes/a', pressed: true })
      .click();
    await expect(
      row.getByRole('button', { name: 'Rebase bots on alrayyes/a' }),
    ).toBeVisible();
    expect(bodies).toEqual([
      {
        path: '/api/v1/repos/rebase-bots/enable',
        body: { forge: 'github', fullName: 'alrayyes/a' },
      },
      {
        path: '/api/v1/repos/rebase-bots/disable',
        body: { forge: 'github', fullName: 'alrayyes/a' },
      },
    ]);
  });

  test('the header buttons switch every repo that needs it', async ({
    page,
  }) => {
    await mockDashboard(page, [
      repo('a'),
      repo('b'),
      repo('c', { rebaseBots: true }),
    ]);
    await page.route('**/api/v1/repos/rebase-bots/*', (route) =>
      route.fulfill({ status: 204 }),
    );
    page.on('dialog', (dialog) => void dialog.accept());
    await page.goto('/settings.html#repositories');

    await page
      .getByRole('button', { name: 'Rebase bots on for 2 repos' })
      .click();
    await expect(page.locator('#repositories-status')).toContainText(
      'Rebase bots on for all 2 repos',
    );
    await expect(
      page.getByRole('button', { name: 'Rebase bots off for 3 repos' }),
    ).toBeVisible();
  });

  test('a one-repo header run names the repo, with no "all"', async ({
    page,
  }) => {
    await mockDashboard(page, [repo('a')]);
    await page.route('**/api/v1/repos/rebase-bots/*', (route) =>
      route.fulfill({ status: 204 }),
    );
    page.on('dialog', (dialog) => void dialog.accept());
    await page.goto('/settings.html#repositories');

    await page
      .getByRole('button', { name: 'Rebase bots on for 1 repo' })
      .click();
    await expect(page.locator('#repositories-status')).toHaveText(
      'Rebase bots on for alrayyes/a.',
    );
  });

  test('a partial failure gives one summary naming the skipped repo', async ({
    page,
  }) => {
    await mockDashboard(page, [repo('a'), repo('b')]);
    await page.route('**/api/v1/repos/rebase-bots/*', (route) =>
      route.request().postDataJSON().fullName === 'alrayyes/b'
        ? route.fulfill({
            status: 500,
            contentType: 'application/json',
            body: JSON.stringify({ error: 'could not save' }),
          })
        : route.fulfill({ status: 204 }),
    );
    page.on('dialog', (dialog) => void dialog.accept());
    await page.goto('/settings.html#repositories');

    await page
      .getByRole('button', { name: 'Rebase bots on for 2 repos' })
      .click();
    await expect(page.locator('#repositories-status')).toHaveText(
      'Rebase bots on for 1 of 2 repos. 1 skipped: alrayyes/b (could not save).',
    );
  });

  test('the header button skips a repo whose forge is locked', async ({
    page,
  }) => {
    await mockDashboard(
      page,
      [repo('a'), repo('b', { forge: 'forgejo' })],
      [
        forgeHealth('github', {
          blocks: [
            {
              code: 'dependabot_unavailable',
              message: 'Dependabot ignores GitHub Apps',
            },
          ],
        }),
        forgeHealth('forgejo'),
      ],
    );
    const calls: unknown[] = [];
    await page.route('**/api/v1/repos/rebase-bots/*', (route) => {
      calls.push(route.request().postDataJSON());
      return route.fulfill({ status: 204 });
    });
    page.on('dialog', (dialog) => void dialog.accept());
    await page.goto('/settings.html#repositories');

    await page
      .getByRole('button', { name: 'Rebase bots on for 1 repo' })
      .click();
    await expect(
      page.getByRole('button', { name: 'Rebase bots off for 1 repo' }),
    ).toBeVisible();
    expect(calls).toEqual([{ forge: 'forgejo', fullName: 'alrayyes/b' }]);
  });

  test('a GitHub App with no token or linked account greys the switch and says why', async ({
    page,
  }) => {
    await mockDashboard(
      page,
      [repo('a')],
      [
        forgeHealth('github', {
          blocks: [
            {
              code: 'dependabot_unavailable',
              message: 'Dependabot ignores GitHub Apps',
            },
          ],
        }),
      ],
    );
    await page.goto('/settings.html#repositories');

    const row = page.locator('#repositories-rows tr').first();
    await expect(
      row.getByRole('button', { name: 'Rebase bots on alrayyes/a' }),
    ).toBeDisabled();
    await expect(row).toContainText(LOCK_TEXT);
    // The tooltip says it is locked, not that a press turns it on.
    await expect(
      row.locator('.repo-control', {
        has: page.getByRole('button', { name: 'Rebase bots on alrayyes/a' }),
      }),
    ).toHaveAttribute(
      'data-tip',
      'Rebase bots: off, locked. The reason is below',
    );
    await expect(
      page.getByRole('button', { name: /^Rebase bots on for/ }),
    ).toHaveCount(0);
    await expectNoAxeViolations(page);
  });

  test('an unreachable forge still locks it, and an unknown code never does', async ({
    page,
  }) => {
    await mockDashboard(
      page,
      [repo('a'), repo('b', { forge: 'forgejo' })],
      [
        forgeHealth('github', {
          reachable: false,
          blocks: [
            {
              code: 'dependabot_unavailable',
              message: 'Dependabot ignores GitHub Apps',
            },
          ],
        }),
        forgeHealth('forgejo', {
          blocks: [{ code: 'something_new', message: 'ignore me' }],
        }),
      ],
    );
    await page.goto('/settings.html#repositories');

    await expect(
      page.getByRole('button', { name: 'Rebase bots on alrayyes/a' }),
    ).toBeDisabled();
    await expect(
      page.getByRole('button', { name: 'Rebase bots on alrayyes/b' }),
    ).toBeEnabled();
    await expectNoAxeViolations(page);
  });
});
