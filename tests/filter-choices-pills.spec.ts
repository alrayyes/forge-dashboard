import AxeBuilder from '@axe-core/playwright';
import { expect, type Page, type Route } from '@playwright/test';
import { dashboardBody } from './dashboard-body-helper';
import { forgeHealth } from './forge-health-helper';
import { pickedValues, pickOnly, togglePicks } from './label-filter-helper';
import { type PillGroup, quickPill } from './quick-pills-helper';
import { test } from './server-fixture';

// #1427: a quick pill is offered only when clicking it would show something,
// like every other filter choice. The one that is active stays, so it can be
// seen and cleared.
// https://github.com/alrayyes/forge-dashboard/issues/1427

function pr(number: number, overrides: Record<string, unknown> = {}) {
  return {
    forge: 'github',
    repo: 'alrayyes/app',
    number,
    title: `Pull request ${number}`,
    url: `https://example.com/pull/${number}`,
    author: 'claude',
    draft: false,
    ci: 'success',
    labels: [],
    createdAt: new Date().toISOString(),
    updatedAt: new Date(Date.now() - (100 - number) * 1000).toISOString(),
    mergeStatus: 'mergeable',
    ...overrides,
  };
}

function issue(number: number, overrides: Record<string, unknown> = {}) {
  return {
    forge: 'github',
    repo: 'alrayyes/app',
    number,
    title: `Issue ${number}`,
    url: `https://example.com/issues/${number}`,
    author: 'ryan',
    labels: [],
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
    ...overrides,
  };
}

async function serve(
  page: Page,
  pullRequests: unknown[],
  issues: unknown[] = [],
) {
  await page.route('**/api/v1/dashboard*', (route: Route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify(
        dashboardBody({
          generatedAt: new Date().toISOString(),
          forges: [forgeHealth('github'), forgeHealth('forgejo')],
          pullRequests,
          issues,
          openIssueCount: issues.length,
          repos: [],
          hiddenDrafts: 0,
        }),
      ),
    }),
  );
}

async function open(
  page: Page,
  path: string,
  pullRequests: unknown[],
  issues: unknown[] = [],
) {
  await page.route('**/api/v1/dashboard/stream*', (route: Route) =>
    route.abort(),
  );
  await serve(page, pullRequests, issues);
  await page.goto(path);
}

const pill = (page: Page, name: string, group?: PillGroup) =>
  quickPill(page, name, group);

test.describe('quick pills offer only what would show something (#1427)', () => {
  test('only the pills some pull request matches are offered', async ({
    page,
  }) => {
    await open(page, '/pull-requests.html', [
      pr(1, { ci: 'success', readyToMerge: true }),
      pr(2, { ci: 'failure' }),
    ]);
    await expect(page.locator('#pr-rows > .row')).toHaveCount(2);

    for (const name of ['Failing', 'Ready']) {
      await expect(pill(page, name)).toBeVisible();
    }
    // Every row is on GitHub, so that pill would show what All shows (#3669).
    for (const name of [
      'GitHub',
      'Forgejo',
      'Conflicting',
      'Out of date',
      'Needs review',
      'Review requested',
    ]) {
      await expect(pill(page, name)).toBeHidden();
    }
  });

  test('the pills follow the other filters', async ({ page }) => {
    await open(page, '/pull-requests.html', [
      pr(1, { ci: 'success', readyToMerge: true }),
      pr(2, { ci: 'failure', author: 'dana' }),
      pr(3, { ci: 'success' }),
    ]);
    await expect(pill(page, 'Failing')).toBeVisible();

    await pickOnly(page, 'author', 'github:claude');

    await expect(pill(page, 'Failing')).toBeHidden();
    await expect(pill(page, 'Ready')).toBeVisible();
  });

  test('the active pill stays offered after a reload that finds nothing for it', async ({
    page,
  }) => {
    await open(page, '/pull-requests.html', [
      pr(1, { ci: 'success' }),
      pr(2, { ci: 'failure' }),
    ]);
    const saved = page.waitForResponse(
      (r) =>
        r.url().includes('/api/v1/settings/filter-state') &&
        r.request().method() !== 'GET',
    );
    await pill(page, 'Failing').click();
    await saved;

    await page.unroute('**/api/v1/dashboard*');
    await serve(page, [pr(1, { ci: 'success' })]);
    await page.reload();

    await expect(pill(page, 'Failing')).toBeVisible();
    await expect(pill(page, 'Failing')).toHaveAttribute('aria-pressed', 'true');
    await expect(pill(page, 'All', 'ci')).toBeVisible();
  });

  test('the Issues page offers a forge only when its issues are on both', async ({
    page,
  }) => {
    await open(page, '/issues.html', [], [issue(1), issue(2)]);
    await expect(page.locator('#issue-rows > .row')).toHaveCount(2);
    await expect(pill(page, 'GitHub')).toBeHidden();
    await expect(pill(page, 'Forgejo')).toBeHidden();

    await page.unrouteAll({ behavior: 'ignoreErrors' });
    await open(
      page,
      '/issues.html',
      [],
      [issue(1), issue(2, { forge: 'forgejo' })],
    );
    await expect(pill(page, 'All', 'forge')).toBeVisible();
    await expect(pill(page, 'GitHub')).toBeVisible();
    await expect(pill(page, 'Forgejo')).toBeVisible();
  });

  test('the forge pills in the Filters sheet follow the same rule on a phone', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await open(page, '/pull-requests.html', [
      pr(1, { ci: 'success' }),
      pr(2, { ci: 'success' }),
    ]);
    await expect(page.locator('#pr-rows > .row')).toHaveCount(2);

    await page.getByRole('button', { name: /^Filters/ }).click();
    const sheet = page.locator('dialog#filter-sheet');

    // Every row is on GitHub: neither forge changes the list.
    await expect(sheet.getByRole('button', { name: 'GitHub' })).toBeHidden();
    await expect(sheet.getByRole('button', { name: 'Forgejo' })).toBeHidden();

    await page.keyboard.press('Escape');
    await page.unrouteAll({ behavior: 'ignoreErrors' });
    await open(page, '/pull-requests.html', [
      pr(1, { ci: 'success' }),
      pr(2, { ci: 'success', forge: 'forgejo', repo: 'h/x' }),
    ]);
    await expect(page.locator('#pr-rows > .row')).toHaveCount(2);
    await page.getByRole('button', { name: /^Filters/ }).click();
    await expect(sheet.getByRole('button', { name: 'GitHub' })).toBeVisible();
    await expect(sheet.getByRole('button', { name: 'Forgejo' })).toBeVisible();
  });

  test('a pill that becomes useful once a pick clears is offered at once', async ({
    page,
  }) => {
    await open(page, '/pull-requests.html', [
      pr(1, { ci: 'failure', repo: 'alrayyes/app' }),
      pr(2, { ci: 'success', forge: 'forgejo', repo: 'h/x' }),
    ]);
    await expect(page.locator('#pr-rows > .row')).toHaveCount(2);
    await pickOnly(page, 'repo', 'forgejo:h/x');
    // The repo pick leaves only the passing Forgejo pull request.
    await expect(pill(page, 'Failing')).toBeHidden();

    await togglePicks(page, 'repo', 'forgejo:h/x');

    // Clearing the repo pick shows the failing GitHub pull request again, and
    // its pill is offered without another action.
    await expect.poll(() => pickedValues(page, 'repo')).toEqual([]);
    await expect(page.locator('#pr-rows > .row')).toHaveCount(2);
    await expect(pill(page, 'Failing')).toBeVisible();
  });

  test('has no axe-core violations with pills hidden', async ({ page }) => {
    await open(page, '/pull-requests.html', [
      pr(1, { ci: 'failure' }),
      pr(2, { ci: 'success' }),
    ]);
    await expect(pill(page, 'Failing')).toBeVisible();

    const results = await new AxeBuilder({ page })
      .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
      .analyze();
    expect(results.violations).toEqual([]);
  });
});
